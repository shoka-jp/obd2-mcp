import { Elm327 } from './vendor/elm327';
import { decodeDtcPair, parseDtcPayload } from './vendor/dtc';
import type { Transport } from './vendor/transport';
import { FREEZE_READINGS, LIVE_READINGS, type FreezeReading, type LiveReading } from './liveValues';
import { decodeMonitors, type MonitorSummary } from './monitors';
import { RestrictedTransport } from './transport';

/** Readings many vehicles do not offer; each is one Mode 01 PID. */
export type HistoryReading = 'warmupsSinceClear' | 'distanceSinceClear' | 'distanceWithMil';

/** Readings that are skipped when the vehicle says it does not have them. */
export type OptionalReading = HistoryReading | LiveReading;

export type Observations = {
  simulated: boolean;
  collectedAt: string;
  milOn: boolean | null;
  reportedCount: number | null;
  stored: string[] | null;
  pending: string[] | null;
  rpm: number | null;
  coolant: number | null;
  /** false when the car answered that no freeze frame is stored; null when it did not answer. */
  freezeStored: boolean | null;
  freezeCode: string | null;
  freezeRpm: number | null;
  freezeCoolant: number | null;
  /** km/h, as recorded with the code. Unknown when the vehicle did not record or return it. */
  freezeSpeed: number | null;
  /** %, calculated engine load as recorded with the code */
  freezeLoad: number | null;
  /** °C, intake air as recorded with the code */
  freezeIntakeTemp: number | null;
  /** %, short-term fuel trim (bank 1) as recorded with the code */
  freezeTrimShort: number | null;
  /** %, long-term fuel trim (bank 1) as recorded with the code */
  freezeTrimLong: number | null;
  /** The car's self-tests since codes were last cleared, from the same response as the warning light. */
  monitors: MonitorSummary | null;
  /** Codes the car keeps after a clear until it confirms the repair. Many older cars do not answer. */
  permanent: string[] | null;
  warmupsSinceClear: number | null;
  /** km */
  distanceSinceClear: number | null;
  /** km */
  distanceWithMil: number | null;
  /** km/h */
  vehicleSpeed: number | null;
  /** °C */
  intakeTemp: number | null;
  /** %, bank 1. Positive when the engine is adding fuel. */
  fuelTrimShort: number | null;
  /** %, bank 1 */
  fuelTrimLong: number | null;
  /** V */
  moduleVoltage: number | null;
  /** %, calculated by the engine computer */
  engineLoad: number | null;
  /** %, throttle position */
  throttle: number | null;
  /** %, as the vehicle reports its fuel tank level */
  fuelLevel: number | null;
  /** °C, outside air */
  ambientTemp: number | null;
  /** °C, engine oil */
  oilTemp: number | null;
  /** s, since the engine was started */
  runTime: number | null;
  /** kPa, absolute pressure in the intake manifold */
  intakePressure: number | null;
  /** degrees before top dead centre; negative when the spark comes after it */
  timingAdvance: number | null;
  /** g/s, air entering the engine as the air flow sensor reports it */
  airFlow: number | null;
  /** Readings the vehicle itself says it does not have. They were not requested. */
  notOffered: OptionalReading[];
  incomplete: boolean;
};

/** The stages of one reading, for a progress display. Skipped stages still count. */
export const READ_STAGES = 13 + FREEZE_READINGS.length + LIVE_READINGS.length;

/** Read-only phone experience. Missing or inconsistent results stay unknown. */
export class PhoneSession {
  private readonly elm: Elm327;
  private reading = false;
  constructor(transport: Transport, private readonly simulated: boolean) {
    this.elm = new Elm327(new RestrictedTransport(transport));
  }

  async connect(): Promise<void> {
    const identity = await this.elm.at('ATI');
    if (!identity || /^(\?|ERROR|NO DATA|STOPPED|UNABLE TO CONNECT)$/i.test(identity)) {
      await this.close();
      throw new Error('Adapter did not provide a usable identity.');
    }
  }

  async read(onProgress?: (done: number, total: number) => void): Promise<Observations> {
    if (this.reading) throw new Error('A read is already in progress.');
    this.reading = true;
    try {
    let incomplete = false;
    let done = 0;
    const stage = <T,>(value: T): T => { onProgress?.(++done, READ_STAGES); return value; };
    const optional = async <T,>(read: () => Promise<T>): Promise<T | null> => {
      try { return await read(); }
      catch { incomplete = true; return null; }
    };
    // Readings that many vehicles do not offer at all. They stay unknown
    // when unanswered, without marking the rest of the reading incomplete.
    const supplementary = async <T,>(read: () => Promise<T>): Promise<T | null> => {
      try { return await read(); }
      catch { return null; }
    };
    const bytes = async (request: string, prefix: string, min: number) => {
      const result = await this.elm.obd(request, prefix);
      if (result.length < min) throw new Error('Incomplete response.');
      return result;
    };
    const status = stage(await optional(() => bytes('0101', '4101', 4)));
    const reportedCount = status ? status[0] & 0x7f : null;
    const milOn = status ? (status[0] & 0x80) !== 0 : null;
    const codes = async (request: string, prefix: string) => {
      const payload = await this.elm.obd(request, prefix);
      // A bare response prefix does not establish an empty code list.
      if (payload.length === 0) throw new Error('Incomplete code response.');
      return parseDtcPayload(payload);
    };
    let stored = stage(await optional(() => codes('03', '43')));
    const pending = stage(await optional(() => codes('07', '47')));
    if (reportedCount !== null && reportedCount > 0 && (!stored || stored.length < reportedCount)) {
      stored = null;
      incomplete = true;
    }
    const rpmBytes = stage(await optional(() => bytes('010C', '410C', 2)));
    const coolantBytes = stage(await optional(() => bytes('0105', '4105', 1)));
    const freeze = stage(await optional(() => bytes('020200', '420200', 2)));
    const freezeCode = freeze ? decodeDtcPair(freeze[0], freeze[1]) : null;
    const freezeRpmBytes = stage(freezeCode ? await optional(() => bytes('020C00', '420C00', 2)) : null);
    const freezeCoolantBytes = stage(freezeCode ? await optional(() => bytes('020500', '420500', 1)) : null);
    // A freeze frame holds the values the vehicle chose to record, so one it
    // does not return stays unknown without marking the reading incomplete.
    const frozen = {} as Record<FreezeReading, number | null>;
    for (const { name, live } of FREEZE_READINGS) {
      const { pid, bytes: length, decode } = LIVE_READINGS.find(reading => reading.name === live)!;
      const hex = pid.toString(16).toUpperCase().padStart(2, '0');
      const answer = stage(freezeCode ? await supplementary(() => bytes(`02${hex}00`, `42${hex}00`, length)) : null);
      frozen[name] = answer ? decode(answer) : null;
    }
    const permanent = stage(await supplementary(() => codes('0A', '4A')));
    // Ask only for the history readings and extra current values the vehicle
    // says it has. When it does not say (no usable answer to the support
    // request), try them all.
    const advertised = stage(await this.advertisedPids());
    const notOffered: OptionalReading[] = [];
    const history = async (name: OptionalReading, pid: number, min: number) => {
      if (advertised.get(pid) === false) { notOffered.push(name); return null; }
      const hex = pid.toString(16).toUpperCase().padStart(2, '0');
      return supplementary(() => bytes(`01${hex}`, `41${hex}`, min));
    };
    const warmupBytes = stage(await history('warmupsSinceClear', 0x30, 1));
    const sinceClearBytes = stage(await history('distanceSinceClear', 0x31, 2));
    const withMilBytes = stage(await history('distanceWithMil', 0x21, 2));
    const live = {} as Record<LiveReading, number | null>;
    for (const { name, pid, bytes: length, decode } of LIVE_READINGS) {
      const answer = stage(await history(name, pid, length));
      live[name] = answer ? decode(answer) : null;
    }
    return {
      simulated: this.simulated, collectedAt: new Date().toISOString(),
      milOn, reportedCount, stored, pending,
      rpm: rpmBytes ? (rpmBytes[0] * 256 + rpmBytes[1]) / 4 : null,
      coolant: coolantBytes ? coolantBytes[0] - 40 : null,
      freezeStored: freeze ? freezeCode !== null : null,
      freezeCode,
      freezeRpm: freezeRpmBytes ? (freezeRpmBytes[0] * 256 + freezeRpmBytes[1]) / 4 : null,
      freezeCoolant: freezeCoolantBytes ? freezeCoolantBytes[0] - 40 : null,
      ...frozen,
      monitors: status ? decodeMonitors(status) : null,
      permanent,
      warmupsSinceClear: warmupBytes ? warmupBytes[0] : null,
      distanceSinceClear: sinceClearBytes ? sinceClearBytes[0] * 256 + sinceClearBytes[1] : null,
      distanceWithMil: withMilBytes ? withMilBytes[0] * 256 + withMilBytes[1] : null,
      ...live,
      notOffered,
      incomplete,
    };
    } finally {
      this.reading = false;
    }
  }

  /**
   * Mode 01 PIDs 01 to 60 whose support the vehicle states, from the support
   * requests 0100 and (when the vehicle advertises those ranges) 0120 and
   * 0140, decoded as in the server's read_supported_pids. A PID missing from the map is
   * unknown: the request failed, or several control modules answered and the
   * shared parser declined to pick one.
   */
  private async advertisedPids(): Promise<Map<number, boolean>> {
    const known = new Map<number, boolean>();
    for (const base of [0x00, 0x20, 0x40]) {
      const hex = base.toString(16).toUpperCase().padStart(2, '0');
      let block: number[];
      try {
        block = await this.elm.obd(`01${hex}`, `41${hex}`);
        if (block.length !== 4) throw new Error('Invalid support bitmap.');
      } catch { break; }
      // Bit A7 is base + 1; bit D0 is base + 32, which says whether the next range exists.
      for (let bit = 0; bit < 32; bit++) known.set(base + bit + 1, (block[bit >> 3] & (0x80 >> (bit & 7))) !== 0);
      if (!known.get(base + 32)) {
        // A range the vehicle does not advertise has none of its PIDs, nor any later range.
        for (let pid = base + 33; pid <= 0x60; pid++) known.set(pid, false);
        break;
      }
    }
    return known;
  }

  close() { return this.elm.close(); }
}
