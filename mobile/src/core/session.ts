import { Elm327 } from './vendor/elm327';
import { decodeDtcPair, parseDtcPayload } from './vendor/dtc';
import type { Transport } from './vendor/transport';
import { decodeMonitors, type MonitorSummary } from './monitors';
import { RestrictedTransport } from './transport';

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
  /** The car's self-tests since codes were last cleared, from the same response as the warning light. */
  monitors: MonitorSummary | null;
  /** Codes the car keeps after a clear until it confirms the repair. Many older cars do not answer. */
  permanent: string[] | null;
  warmupsSinceClear: number | null;
  /** km */
  distanceSinceClear: number | null;
  /** km */
  distanceWithMil: number | null;
  incomplete: boolean;
};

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

  async read(): Promise<Observations> {
    if (this.reading) throw new Error('A read is already in progress.');
    this.reading = true;
    try {
    let incomplete = false;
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
    const status = await optional(() => bytes('0101', '4101', 4));
    const reportedCount = status ? status[0] & 0x7f : null;
    const milOn = status ? (status[0] & 0x80) !== 0 : null;
    const codes = async (request: string, prefix: string) => {
      const payload = await this.elm.obd(request, prefix);
      // A bare response prefix does not establish an empty code list.
      if (payload.length === 0) throw new Error('Incomplete code response.');
      return parseDtcPayload(payload);
    };
    let stored = await optional(() => codes('03', '43'));
    const pending = await optional(() => codes('07', '47'));
    if (reportedCount !== null && reportedCount > 0 && (!stored || stored.length < reportedCount)) {
      stored = null;
      incomplete = true;
    }
    const rpmBytes = await optional(() => bytes('010C', '410C', 2));
    const coolantBytes = await optional(() => bytes('0105', '4105', 1));
    const freeze = await optional(() => bytes('020200', '420200', 2));
    const freezeCode = freeze ? decodeDtcPair(freeze[0], freeze[1]) : null;
    const freezeRpmBytes = freezeCode ? await optional(() => bytes('020C00', '420C00', 2)) : null;
    const freezeCoolantBytes = freezeCode ? await optional(() => bytes('020500', '420500', 1)) : null;
    const permanent = await supplementary(() => codes('0A', '4A'));
    const warmupBytes = await supplementary(() => bytes('0130', '4130', 1));
    const sinceClearBytes = await supplementary(() => bytes('0131', '4131', 2));
    const withMilBytes = await supplementary(() => bytes('0121', '4121', 2));
    return {
      simulated: this.simulated, collectedAt: new Date().toISOString(),
      milOn, reportedCount, stored, pending,
      rpm: rpmBytes ? (rpmBytes[0] * 256 + rpmBytes[1]) / 4 : null,
      coolant: coolantBytes ? coolantBytes[0] - 40 : null,
      freezeStored: freeze ? freezeCode !== null : null,
      freezeCode,
      freezeRpm: freezeRpmBytes ? (freezeRpmBytes[0] * 256 + freezeRpmBytes[1]) / 4 : null,
      freezeCoolant: freezeCoolantBytes ? freezeCoolantBytes[0] - 40 : null,
      monitors: status ? decodeMonitors(status) : null,
      permanent,
      warmupsSinceClear: warmupBytes ? warmupBytes[0] : null,
      distanceSinceClear: sinceClearBytes ? sinceClearBytes[0] * 256 + sinceClearBytes[1] : null,
      distanceWithMil: withMilBytes ? withMilBytes[0] * 256 + withMilBytes[1] : null,
      incomplete,
    };
    } finally {
      this.reading = false;
    }
  }

  close() { return this.elm.close(); }
}
