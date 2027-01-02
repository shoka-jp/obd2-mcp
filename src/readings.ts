/**
 * The readings of a car, as the tools of the server give them. They need neither the MCP library nor Node.js, so that a page in a browser
 * can use the same code, and nothing here clears codes: test/browser-entry.mjs keeps it so.
 */
import { NoDataError, NotSupportedError, type Elm327 } from "./elm327.js";
import { decodeDtcPair, isFilledUp, needsProtocol, parseDtcPayload } from "./dtc.js";
import { codeInfo } from "./dtc-info.js";
import { PID_BY_NAME, DEFAULT_PIDS, FREEZE_PIDS, oxygenLayoutError, resolvePidName, unknownPidMessage } from "./pids.js";
import { requireBytes, sensorReader, type Reading } from "./sensors.js";
import { allCodes, anyOn, decodeAnswers, listsEngineMonitors, moduleName, type ModuleAnswer, type ModuleValue } from "./modules.js";
import { SUPPORT_MIDS, supportedMids, isNegative06, describeMid, parseMonitorTests, type MonitorTest } from "./mode06.js";
import { CAN_PROTOCOLS, calibrationIds, calibrationVerificationNumbers, ecuName, isNegative, protocolKind, protocolName, protocolNumber, reassembleByHeader, supportedInfoPids } from "./mode09.js";
import { discoverSupportedPids } from "./supported-pids.js";
import { adapterNote } from "./adapter-note.js";
import { connectionBroke, errorHint } from "./hints.js";
import { withoutLateNumber, withoutNumber } from "./vin.js";
import { decodeFuelSystemStatus, decodeFuelType, decodeObdStandard, decodeOxygenSensors, engineFor, REFRIGERANT_NOTE, type EngineType, type FuelSystemStatus, type OxygenSensors } from "./vehicle-info.js";

const MONITORS_B = ["misfire", "fuel_system", "components"] as const;
const MONITORS_CD = [
  "catalyst",
  "heated_catalyst",
  "evaporative_system",
  "secondary_air_system",
  "ac_refrigerant",
  "oxygen_sensor",
  "oxygen_sensor_heater",
  "egr_system",
] as const;
/** Byte C/D bits for diesels that set bit 3 of byte B; bits 2 and 4 are reserved. Older diesels use the meanings above. */
const MONITORS_CD_DIESEL: Array<[number, string]> = [
  [0, "nmhc_catalyst"],
  [1, "nox_scr"],
  [3, "boost_pressure"],
  [5, "exhaust_gas_sensor"],
  [6, "pm_filter"],
  [7, "egr_vvt_system"],
];

/** In every result of the simulated car, for clients that do not pass on the server instructions. */
const MOCK_NOTE = "Mock vehicle data — no real car is connected. If the user means a real car, tell them and offer to connect first (find_adapter, then use_adapter).";

/** Seconds after which a report begins nothing new: when the client gives up, everything read so far is lost, too. A part that has begun may still send a few requests. */
const REPORT_SECONDS = 45;
const NO_TIME = `Not read: this report had already taken ${REPORT_SECONDS} seconds, and many programs give up after 60. Read this part on its own.`;

/**
 * How much the car was driven since its codes were cleared. Every report with the default sensors has them if the car answers: after a
 * repair, and on a used car, "no codes" means little before that.
 */
const SINCE_CLEAR = ["warmups_since_clear", "distance_since_clear"];

/**
 * Sensors the default report reads in addition when a related code is present. The code ranges
 * come from widely published code lists: evaporative system P0440-P0459, misfire P0300-P0312, mixture too lean or too rich P0171, P0172,
 * P0174 and P0175, catalyst efficiency of bank 1 P0420-P0424 and of bank 2 P0430-P0434 (the oxygen sensor voltages and the catalyst temperatures of that bank), coolant warm-up and thermostat P0125, P0126 and P0128, mass air flow sensor circuit P0100-P0104, bank 1 oxygen sensor circuit and heater P0130-P0135 (sensor 1) and P0136-P0141 (sensor 2), bank 2 oxygen sensor circuit and heater P0150-P0155 (sensor 1) and P0156-P0161 (sensor 2), exhaust gas recirculation (EGR) P0400-P0409, fuel pressure and fuel rail pressure sensor P0087-P0094 and P0190-P0194, throttle and accelerator pedal position sensor circuits P0120-P0124 and P0220-P0229, intake air temperature sensor circuit P0110-P0114. The bank 1 mixture codes (P0171, P0172) and the bank 1 sensor 1 codes also ask for the measured lambda of a wide-range upstream sensor (PID 24 or 34), which such a car reports instead of a sensor voltage. Two entries may name the same sensors; each sensor is read once.
 * pidsByLayout lists sensors whose names depend on how the vehicle numbers its oxygen sensors (PID 13 or 1D): the
 * layout is asked first and only the names for that layout are read; when neither PID answers, none are.
 */
const REPORT_ADDITIONS = [
  {
    codes: /^P04[45][0-9]$/,
    pids: ["evap_purge", "evap_vapor_pressure"],
    because: "an evaporative system code",
    caution: "One reading does not confirm or rule out a leak.",
  },
  {
    codes: /^P03(?:0[0-9]|1[0-2])$/,
    pids: ["stft_b2", "ltft_b2"],
    because: "a misfire code",
    caution: "Fuel trims do not show which cylinder misfires, and only engines with two cylinder banks report bank 2.",
  },
  {
    codes: /^P017[12]$/,
    pids: ["stft_b2", "ltft_b2", "o2_b1s1_lambda", "o2_b1s1_lambda_pid34"],
    because: "a lean or rich mixture code",
    caution: "Bank 2 fuel trims are read to compare with bank 1; the comparison does not identify the cause, and engines with one cylinder bank do not report bank 2. The measured air-fuel ratio (lambda) of a wide-range upstream sensor is also asked for (o2_b1s1_lambda, or o2_b1s1_lambda_pid34 on cars that report sensor current), because such a car does not report a sensor voltage; cars with a switching sensor do not answer it. The engine control holds lambda close to 1 while it can correct the mixture, so a value near 1 does not rule out a problem, and one reading does not show whether the sensor is faulty or what the cause is.",
  },
  {
    codes: /^P017[45]$/,
    pids: ["stft_b2", "ltft_b2"],
    because: "a lean or rich mixture code",
    caution: "Bank 2 fuel trims are read to compare with bank 1; the comparison does not identify the cause, and engines with one cylinder bank do not report bank 2.",
  },
  {
    codes: /^P042[0-4]$/,
    pids: ["o2_b1s1_voltage", "o2_b1s2_voltage", "catalyst_temp_b1s1", "catalyst_temp_b1s2"],
    because: "a bank 1 catalyst efficiency code",
    caution: "The bank 1 oxygen sensor voltages before and after the catalyst are read to look at side by side; one reading of each does not show whether the catalyst is good or bad, and cars with a wide-range upstream sensor do not report its voltage here. The catalyst temperatures of that bank are also asked for; many cars do not report them, on many that do the value is calculated by the engine control rather than measured, and a temperature does not show whether the catalyst is good or bad. The exhaust system is very hot: do not touch it to check.",
  },
  {
    codes: /^P043[0-4]$/,
    pids: ["catalyst_temp_b2s1", "catalyst_temp_b2s2"],
    pidsByLayout: {
      "13": ["o2_b2s1_voltage", "o2_b2s2_voltage"],
      "1D": ["o2_b2s1_voltage_pid16", "o2_b2s2_voltage_pid17"],
    },
    because: "a bank 2 catalyst efficiency code",
    caution: "The bank 2 oxygen sensor voltages before and after the catalyst are read to look at side by side; one reading of each does not show whether the catalyst is good or bad, cars with a wide-range upstream sensor do not report its voltage here, and which sensor names are read depends on how the car numbers its oxygen sensors (PID 13 or 1D). The catalyst temperatures of that bank are also asked for; many cars do not report them, on many that do the value is calculated by the engine control rather than measured, and a temperature does not show whether the catalyst is good or bad. The exhaust system is very hot: do not touch it to check.",
  },
  {
    codes: /^P012[568]$/,
    pids: ["run_time", "ambient_temp"],
    because: "a coolant warm-up or thermostat code",
    caution: "The run time since engine start and the outside air temperature are read to set beside the coolant temperature: a low coolant temperature is expected shortly after a cold start, and one reading does not show whether the thermostat is faulty.",
  },
  {
    codes: /^P010[0-4]$/,
    pids: ["intake_map", "baro"],
    because: "a mass air flow sensor circuit code",
    caution: "The intake manifold pressure and the barometric pressure are read to set beside the air flow reading (maf, among the default sensors); many cars with an air flow sensor do not report a manifold pressure, and one reading does not show whether the air flow sensor is faulty.",
  },
  {
    codes: /^P013[0-5]$/,
    pids: ["o2_b1s1_voltage", "o2_b1s1_lambda", "o2_b1s1_lambda_pid34"],
    because: "a bank 1 sensor 1 oxygen sensor code",
    caution: "The voltage of the bank 1 oxygen sensor before the catalyst is read; one reading does not show whether the sensor is faulty, a heater circuit code (P0135) cannot be judged from the voltage, and cars with a wide-range upstream sensor do not report its voltage here. The measured air-fuel ratio (lambda) of a wide-range upstream sensor is also asked for (o2_b1s1_lambda, or o2_b1s1_lambda_pid34 on cars that report sensor current), because such a car does not report a sensor voltage; cars with a switching sensor do not answer it. The engine control holds lambda close to 1 while it can correct the mixture, so a value near 1 does not rule out a problem, and one reading does not show whether the sensor is faulty or what the cause is.",
  },
  {
    codes: /^P01(?:3[6-9]|4[01])$/,
    pids: ["o2_b1s2_voltage"],
    because: "a bank 1 sensor 2 oxygen sensor code",
    caution: "The voltage of the bank 1 oxygen sensor after the catalyst is read; one reading does not show whether the sensor is faulty, and a heater circuit code (P0141) cannot be judged from the voltage.",
  },
  {
    codes: /^P015[0-5]$/,
    pids: [],
    pidsByLayout: { "13": ["o2_b2s1_voltage"], "1D": ["o2_b2s1_voltage_pid16"] },
    because: "a bank 2 sensor 1 oxygen sensor code",
    caution: "The voltage of the bank 2 oxygen sensor before the catalyst is read; one reading does not show whether the sensor is faulty, a heater circuit code (P0155) cannot be judged from the voltage, cars with a wide-range upstream sensor do not report its voltage here, and which sensor name is read depends on how the car numbers its oxygen sensors (PID 13 or 1D).",
  },
  {
    codes: /^P01(?:5[6-9]|6[01])$/,
    pids: [],
    pidsByLayout: { "13": ["o2_b2s2_voltage"], "1D": ["o2_b2s2_voltage_pid17"] },
    because: "a bank 2 sensor 2 oxygen sensor code",
    caution: "The voltage of the bank 2 oxygen sensor after the catalyst is read; one reading does not show whether the sensor is faulty, a heater circuit code (P0161) cannot be judged from the voltage, and which sensor name is read depends on how the car numbers its oxygen sensors (PID 13 or 1D).",
  },
  {
    codes: /^P040[0-9]$/,
    pids: ["commanded_egr", "egr_error"],
    because: "an exhaust gas recirculation (EGR) code",
    caution: "The commanded EGR and the EGR error (the difference between commanded and actual EGR) are read; cars without EGR, or that do not report it, do not answer them, the commanded value is often 0 % with the engine idling or off, and one reading does not show whether the EGR valve is faulty.",
  },
  {
    codes: /^P0(?:08[7-9]|09[0-4]|19[0-4])$/,
    pids: ["fuel_pressure", "fuel_rail_pressure", "fuel_rail_abs_pressure"],
    because: "a fuel pressure code",
    caution: "The fuel pressure values a car may report are read (fuel_pressure, fuel_rail_pressure, fuel_rail_abs_pressure); which of them a car answers differs and many cars answer none, the value depends on engine load and on the type of fuel system, and one reading does not show whether the pump, the regulator or the pressure sensor is faulty. Fuel lines stay under pressure: do not loosen them to check.",
  },
  {
    codes: /^P0(?:12[0-4]|22[0-9])$/,
    pids: ["relative_throttle", "throttle_b", "accelerator_pedal", "accelerator_pedal_e"],
    because: "a throttle or accelerator pedal position sensor code",
    caution: "The other throttle and accelerator pedal position values a car may report are read (relative_throttle, throttle_b, accelerator_pedal, accelerator_pedal_e) to set beside the throttle position (throttle, among the default sensors); which of them a car answers differs, and one reading does not show whether a sensor, the wiring or the throttle body is faulty. Do not operate the pedal to check while the car is moving.",
  },
  {
    codes: /^P011[0-4]$/,
    pids: ["ambient_temp"],
    because: "an intake air temperature sensor circuit code",
    caution: "The outside air temperature is read to set beside the intake air temperature (intake_air_temp, among the default sensors): with a cold engine that has not run for some hours the two are usually close, and the intake air reads higher once the engine bay is warm. Many cars do not report the outside air temperature, and one reading does not show whether the intake air temperature sensor or its wiring is faulty.",
  },
] as const;

/** In results of cars on which several control modules answer. */
const SEVERAL_MODULES = "Several control modules of this car answered. modules shows what each one said, so say which one a code comes from. null means unknown, never that there are no codes. usual_role is what the address usually stands for, not something the module said.";
const ENGINE_BY_MONITORS = "Its readiness monitors: no other module lists any for misfire, fuel system or emission control (0101). The addresses do not show it.";

/** A USB adapter has power from the computer, so it can go from car to car without losing its connection. */
const SILENT_MODULE = " A module that answered before and now says nothing at all may belong to another car: if the adapter was moved, call reconnect and read again.";

export const SWITCHED = "The adapter connection was changed while this call was running, so its result was dropped: it could mix two cars. Call it again.";

/** The connection in use. use_adapter can replace it during a session, so every reading looks here. */
export interface Session { elm: Elm327; mock: boolean }

export interface CarReaderOptions {
  /** Gets the codes that were read. */
  remember?: (codes: Array<string | null | undefined>) => void;
  /** Clock for the time limit of a report, in milliseconds. Not the time of day, which can jump when the computer sets its clock. */
  now?: () => number;
  /** Instead of REPORT_SECONDS. */
  reportSeconds?: number;
}

export interface CollectOptions {
  /** Other live sensors than the usual ones. */
  pids?: string[];
  signal?: AbortSignal;
  /** Before each part: its number, how many there are, its name, and a sentence in English. */
  progress?: (part: number, parts: number, name: string, message: string) => void | Promise<void>;
}

export function carReader(session: Session, { remember = () => {}, now = () => performance.now(), reportSeconds = REPORT_SECONDS }: CarReaderOptions = {}) {
  /** Every result goes through here: what it quotes from the adapter must not hold the number of the car. */
  const asText = (payload: unknown) => ({ type: "text" as const, text: JSON.stringify(payload, (_, value) => (typeof value === "string" ? withoutLateNumber(value) : value)) });

  const wrap = (data: Record<string, unknown>) => {
    const engine = session.elm.engineByMonitors();
    const text = JSON.stringify(data);
    // Only beside something that this module said: the battery voltage, for example, is what the adapter measures.
    const said = engine !== undefined && text.includes(`"${engine}"`);
    // The link broke in the middle: what was read stays, and the next step comes with it.
    const lost = data.hint === undefined && /Adapter connection is unusable: [^"\\]*/.exec(text)?.[0];
    const payload = {
      ...data,
      ...(lost ? { hint: errorHint(lost, session.elm.describe()) } : {}),
      ...(said ? { engine_module: { address: engine, known_by: ENGINE_BY_MONITORS } } : {}),
      source: session.elm.describe(),
      ...(session.mock ? { simulated: true, note: data.note ?? MOCK_NOTE } : {}),
    };
    return { content: [asText(payload)] };
  };

  const fail = (err: unknown, data: Record<string, unknown> = {}) => {
    const message = String(err instanceof Error ? err.message : err);
    const hint = errorHint(message, session.elm.describe());
    // The hint goes by the whole text. What "no data" and a refusal quote is no part of a number.
    const error = err instanceof NoDataError ? message : withoutNumber(message);
    return {
      content: [asText({ error, ...(hint ? { hint } : {}), ...data })],
      isError: true,
    };
  };

  /** The modules that report trouble codes and those in these answers; a single null when one module answers for the car. */
  const modulesIn = (...answers: ModuleValue<unknown>[][]) => {
    const named = [...session.elm.modules, ...answers.flat().flatMap(({ module }) => module ?? [])];
    return named.length > 0 ? [...new Set(named)].sort() : [null];
  };

  /** Why the answers of a module cannot be used, by the name of the value. */
  const errorsOf = (errors: Record<string, string | undefined>) => {
    const found = Object.entries(errors).filter(([, error]) => error);
    return found.length ? { errors: Object.fromEntries(found) as Record<string, string> } : {};
  };

  /** `data` holds the values for the whole car. They are left out when a module could not be read: they would look complete. */
  const wrapModules = (data: Record<string, unknown>, modules: Array<{ address?: string; errors?: Record<string, string> }>, codes: string[], hint = "") => {
    remember(codes);
    const info = codeInfo(codes);
    const more = { ...(info ? { code_info: info } : {}), ...(modules.some(m => m.address) ? { modules, note: `${SEVERAL_MODULES}${hint}` } : {}) };
    const errors = modules.flatMap(m => Object.entries(m.errors ?? {}).map(([name, error]) => `${m.address} ${name}: ${error}`));
    return errors.length ? fail(new Error(`Not every control module could be read (${errors.join("; ")})`), more) : wrap({ ...data, ...more });
  };

  /** The warning light, the number of stored codes and whether there are monitors, by module (0101). */
  const decodeStatus = (b: number[]) => {
    requireBytes(b, 4, "0101");
    const engine_monitors = listsEngineMonitors(b);
    return { mil_on: (b[0] & 0x80) !== 0, dtc_count: b[0] & 0x7f, reports_monitors: engine_monitors || (b[1] & 0x04) !== 0, engine_monitors };
  };

  const sensors = sensorReader(() => session.elm);

  /** Nearly every low-cost adapter gets this note, and connection_status comes before the first reading: its owner should not hear of it every time. */
  const aboutAdapter = (identity: string) => {
    const note = adapterNote(identity);
    return note ? { adapter_note: `${note} As long as the readings work, do not bring this up.` } : {};
  };

  /** Trouble codes by module. */
  const readCodes = async (mode: "03" | "07" | "0A", answer: string) => {
    const { elm } = session;
    const answers = await elm.answers(mode, answer);
    const decode = (lists: ModuleAnswer[], can?: boolean) => decodeAnswers(lists, (bytes, module) => parseDtcPayload(bytes, module === null ? can : module.length > 2));
    // The address of a module shows how its list is to be read. For a car with one module the adapter knows it.
    const list = answers.find(({ module }) => module === null)?.bytes;
    if (!list || !needsProtocol(list)) return decode(answers);
    const protocol = protocolNumber([await elm.at("ATDPN")]);
    const can = protocol === null ? undefined : protocol > "5"; // 1 to 5 are the older ones
    // A CAN list has an odd number of bytes and an older one an even number. If the adapter says otherwise, the car fills its
    // list up, a byte is lost, or the adapter is wrong. Then the address of the module decides, and also if it says nothing.
    if (can === (list.length % 2 === 1)) return decode(answers, can);
    if (can === undefined && !isFilledUp(list)) {
      try { return decode(answers); } catch { /* not clear */ }
    }
    const [named, ...others] = await elm.withAddresses(mode, answer).catch((err): ModuleAnswer[] => {
      if (/^Adapter rejected ATH1/.test(err.message)) return [];
      throw new Error(`Incomplete response to "${mode}": the list is not clear, and a second read failed (${err.message})`);
    });
    // There is no address. If the adapter does not tell the protocol either, a list that both kinds of car can send is read
    // as that of an older one, where every single code from P0100 to P02FF looks like this.
    if (!named?.module) return decode(answers, can);
    if (named.error || others.length > 0) throw new Error(`Incomplete response to "${mode}": the list is not clear, and a second read did not match (${named.error ?? "several control modules answered"})`);
    return decode([{ module: null, bytes: named.bytes }], named.module.length > 2);
  };

  const readDtcs = async () => {
    try {
      const readStatus = async () => decodeAnswers(await session.elm.answers("0101", "4101"), decodeStatus);
      let refused = false;
      const readList = (mode: "03" | "07", answer: string) => readCodes(mode, answer).catch(e => {
        if (!(e instanceof NoDataError)) throw e;
        if (mode === "03") refused = e instanceof NotSupportedError;
        return [];
      });
      let status = await readStatus();
      let stored = await readList("03", "43");
      const pending = await readList("07", "47");
      // When 03 or 07 is the first request that several modules answer, nobody knows who sent what was read before.
      const unnamed = (values: ModuleValue<unknown>[]) => session.elm.modules.length > 0 && values.some(v => v.module === null);
      if (unnamed(stored)) stored = await readList("03", "43");
      if (unnamed(status)) status = await readStatus();
      // A module can count more codes than it sends. If a line was lost, the next list is whole. The same list twice is all
      // that this car sends: its codes are shown then, but never in the place of a whole list.
      const tooShort = () => status.flatMap(({ module, value }) => {
        const list = stored.find(v => v.module === module);
        const codes = list?.value ?? [];
        return value && !list?.error && codes.length < value.dtc_count ? [{ module, count: value.dtc_count, codes }] : [];
      });
      const before = tooShort();
      if (before.length > 0) {
        stored = await readList("03", "43");
        if (unnamed(status)) status = await readStatus();
      }
      const short = before.length > 0 ? tooShort().map(s => ({ ...s, first: before.find(b => b.module === s.module)?.codes })) : [];
      const incomplete = short.filter(({ codes, first }) => first?.join() === codes.join());
      // On J1850 and ISO 9141-2 (protocols 1 to 3), a module without codes need not answer 03. Its own status can then say
      // that there are none, if nothing in it speaks against that: a light that is on belongs to a code, and a status that
      // names no monitor may not be filled in at all. To refuse 03 is not silence. And the engine has to be among the modules
      // that were heard, because nobody else can speak for it.
      const quiet = status.filter(({ module, value }) => value?.dtc_count === 0 && !value.mil_on && value.reports_monitors && !stored.some(v => v.module === module) && !session.elm.refuses(module, "03"));
      const possible = quiet.length > 0 && !refused && status.some(({ value }) => value?.engine_monitors);
      const silent = possible && /^[123]$/.test(protocolNumber([await session.elm.at("ATDPN")]) ?? "") ? quiet.map(({ module }) => module) : [];
      const modules = modulesIn(status, stored, pending).map(module => {
        const of = <T>(values: ModuleValue<T>[]) => values.find(v => v.module === module);
        const [light, codes, early] = [of(status), of(stored), of(pending)];
        const partly = incomplete.find(s => s.module === module);
        const lost = partly ? undefined : short.find(s => s.module === module);
        const missing = lost && `Incomplete stored DTC response: vehicle reports ${lost.count} code(s), received ${lost.first?.length ?? "all"}, then ${lost.codes.length}`;
        if (missing && module === null) throw new Error(missing);
        return {
          ...moduleName(module),
          mil_on: light?.value?.mil_on ?? null,
          dtc_count: light?.value?.dtc_count ?? null,
          stored_dtcs: partly ? null : codes?.value ?? (silent.includes(module) ? [] : null),
          ...(partly ? { stored_dtcs_incomplete: partly.codes } : {}),
          pending_dtcs: early?.value ?? null,
          ...errorsOf({ mil_on: light?.error, stored_dtcs: codes?.error ?? missing, pending_dtcs: early?.error }),
        };
      });
      const counts = modules.map(m => m.dtc_count);
      const sent = allCodes(modules.map(m => m.stored_dtcs_incomplete ?? m.stored_dtcs));
      const allPending = allCodes(modules.map(m => m.pending_dtcs));
      const notes = [
        ...(silent.length ? [`${silent.map(module => module ?? "The car").join(", ")} sent no list of stored codes (03), as older cars may do when there are none. The status (0101) of the same control module shows that there are none: its count is 0 and it does not turn the warning light on.`] : []),
        ...incomplete.map(({ module, count, codes }) => `${module ?? "The car"} counts ${count} stored code${count === 1 ? "" : "s"} (0101), but sent ${codes.length ? `only ${codes.length}` : "none"} (03), twice the same.`),
        ...(incomplete.length ? ["So stored_dtcs_incomplete is not the whole list. Say that the car counts more codes than it names, and that another scan tool or a workshop may be able to read the others."] : []),
      ];
      return wrapModules({
        mil_on: anyOn(modules.map(m => m.mil_on)),
        dtc_count: counts.includes(null) ? null : counts.reduce((sum: number, count) => sum + count!, 0),
        stored_dtcs: incomplete.length ? null : sent,
        ...(incomplete.length ? { stored_dtcs_incomplete: sent ?? [] } : {}),
        ...(notes.length ? { stored_dtcs_note: notes.join(" ") } : {}),
        pending_dtcs: allPending,
      }, modules, [...(sent ?? []), ...(allPending ?? [])], modules.some(m => !m.errors && [m.mil_on, m.stored_dtcs, m.pending_dtcs].every(said => said === null)) ? SILENT_MODULE : "");
    } catch (err) {
      return fail(err);
    }
  };

  const readPermanentDtcs = async () => {
    try {
      let permanent: ModuleValue<string[]>[] = [];
      let note: string | undefined;
      await session.elm.findCar();
      try {
        permanent = await readCodes("0A", "4A");
      } catch (e) {
        if (e instanceof NotSupportedError) {
          note = "The vehicle reported Mode 0A (permanent codes) as unsupported. This is not a confirmed empty list.";
        } else if (e instanceof NoDataError) {
          note = "No answer to Mode 0A: the vehicle may not support permanent codes (common before about 2010), or the ignition is off. This is not a confirmed empty list.";
        } else {
          throw e;
        }
      }
      if (note) return wrap({ permanent_dtcs: null, note });
      const modules = modulesIn(permanent).map(module => {
        const codes = permanent.find(v => v.module === module);
        return { ...moduleName(module), permanent_dtcs: codes?.value ?? null, ...errorsOf({ permanent_dtcs: codes?.error }) };
      });
      const all = allCodes(modules.map(m => m.permanent_dtcs));
      return wrapModules({ permanent_dtcs: all }, modules, all ?? []);
    } catch (err) {
      return fail(err);
    }
  };

  // PID 13 or 1D (which oxygen sensor locations are fitted): a vehicle answers one of the two.
  const readOxygenSensors = async (): Promise<OxygenSensors | null> => {
    for (const pid of ["13", "1D"] as const) {
      try {
        const bytes = await session.elm.obd(`01${pid}`, `41${pid}`);
        requireBytes(bytes, 1, `01${pid}`);
        return decodeOxygenSensors(pid, bytes[0]);
      } catch {
        // Not answered or not readable: try the other layout, otherwise unknown.
      }
    }
    return null;
  };

  const readLiveData = async ({ pids }: { pids?: string[] }, late = () => false) => {
    const values: Record<string, Reading | { error: string }> = {};
    const renamed: Record<string, string> = {};
    // Asked at most once per call, and only when a requested sensor depends on it.
    let oxygenLayout: "13" | "1D" | null | undefined;
    const wanted = pids && pids.length > 0 ? pids : DEFAULT_PIDS;
    if (wanted.some(input => "name" in resolvePidName(input))) await session.elm.findCar();
    for (const input of wanted) {
      const resolved = resolvePidName(input);
      if (!("name" in resolved)) {
        values[input] = { error: unknownPidMessage(input, resolved.suggestions) };
        continue;
      }
      const name = resolved.name;
      if (name !== input.trim().toLowerCase()) renamed[input] = name;
      if (name in values) continue;
      if (late()) {
        values[name] = { error: NO_TIME };
        continue;
      }
      const def = PID_BY_NAME.get(name)!;
      try {
        if (def.layout) {
          if (oxygenLayout === undefined) oxygenLayout = (await readOxygenSensors())?.pid ?? null;
          const refused = oxygenLayoutError(def, oxygenLayout);
          if (refused) {
            values[name] = { error: refused };
            continue;
          }
        }
        values[name] = await sensors.read(def);
      } catch (err) {
        values[name] = { error: err instanceof NoDataError ? "No data: the PID may be unsupported, the ignition may be off, or the vehicle may not have responded." : String(err instanceof Error ? err.message : err) };
      }
    }
    // When no value could be read, the first error is the cause of all.
    const errors = Object.values(values).map(v => ("error" in v ? v.error : undefined));
    const hint = errors.every(error => error !== undefined) && errorHint(errors[0]!, session.elm.describe());
    return wrap({ live_data: values, ...(hint ? { hint } : {}), ...(Object.keys(renamed).length ? { names_used: renamed } : {}) });
  };

  const readFreezeFrame = async (late = () => false) => {
    // Freeze frames of other modules than the engine: only their code is read.
    let others: Array<{ address?: string; dtc?: string | null; error?: string }> = [];
    const more = () => (others.length ? { other_modules: others } : {});
    try {
      const { elm } = session;
      await elm.findCar();
      const frameCode = (b: number[]) => {
        requireBytes(b, 2, "020200");
        return decodeDtcPair(b[0], b[1]);
      };
      const answers = await elm.answers("020200", "420200");
      const frames = decodeAnswers(answers, frameCode);
      const none = frames.filter(f => f.value === null).flatMap(f => f.module ?? []);
      others = frames.filter(f => f.module !== null && f.value !== null).map(f => ({ ...moduleName(f.module), ...(f.error ? { error: f.error } : { dtc: f.value }) }));
      const { module, bytes } = elm.engineAnswer("020200", answers);
      others = others.filter(f => f.address !== module);
      const dtc = frameCode(bytes);
      const from = module ? { module } : {};
      // With several modules the note names those that say so: a silent one may still have a frame.
      if (!dtc) return wrap({ freeze_frame: null, ...from, ...more(), note: `No freeze frame stored${none.length ? ` in control module ${none.join(", ")}` : ""}.${others.length ? " See other_modules." : ""}` });
      const conditions: Record<string, { value: number; unit: string } | { error: string }> = {};
      for (const name of FREEZE_PIDS) {
        if (late()) {
          conditions[name] = { error: NO_TIME };
          continue;
        }
        try {
          const { value, unit } = await sensors.read(PID_BY_NAME.get(name)!, "02");
          conditions[name] = { value, unit };
        } catch (err) {
          // A value that the car gives no data for is left out. One that could not be read costs only itself and stays visible.
          if (!(err instanceof NoDataError)) conditions[name] = { error: String(err instanceof Error ? err.message : err) };
        }
      }
      const codes = [dtc, ...others.flatMap(f => f.dtc ?? [])];
      remember(codes);
      const info = codeInfo(codes);
      const [hint] = Object.values(conditions).flatMap(v => ("error" in v ? errorHint(v.error, elm.describe()) ?? [] : []));
      return wrap({ freeze_frame: { dtc, conditions }, ...(hint ? { hint } : {}), ...from, ...more(), ...(info ? { code_info: info } : {}) });
    } catch (err) {
      if (err instanceof NoDataError) return wrap({ freeze_frame: null, ...more(), note: "Freeze frame unavailable: the vehicle returned no data; this does not confirm that no frame is stored." });
      return fail(err, more());
    }
  };

  /** Decode PID 01 or PID 41 bytes B-D: [available or enabled, incomplete] per monitor. */
  const monitorBits = (b: number[], diesel: boolean, off: string) => {
    const monitors: Record<string, string> = {};
    MONITORS_B.forEach((name, i) => {
      const available = (b[1] & (1 << i)) !== 0;
      const incomplete = (b[1] & (1 << (i + 4))) !== 0;
      monitors[name] = !available ? off : incomplete ? "incomplete" : "complete";
    });
    const cd: Array<[number, string]> = diesel ? MONITORS_CD_DIESEL : MONITORS_CD.map((name, i) => [i, name]);
    for (const [bit, name] of cd) {
      const available = (b[2] & (1 << bit)) !== 0;
      const incomplete = (b[3] & (1 << bit)) !== 0;
      monitors[name] = !available ? off : incomplete ? "incomplete" : "complete";
    }
    return monitors;
  };

  const readReadiness = async () => {
    try {
      const { elm } = session;
      // 0100 shows which modules the car has. Without that, 0101 of a gearbox alone, when the engine is silent once, would count as that of the car.
      await elm.findCar();
      const answers = await elm.answers("0101", "4101");
      const { module, bytes: b } = elm.engineAnswer("0101", answers);
      requireBytes(b, 4, "0101");
      // The monitors are those of the engine module; every module says whether the light is on.
      const status = decodeAnswers(answers, decodeStatus);
      const modules = modulesIn(status).map(address => {
        const own = status.find(s => s.module === address);
        return { ...moduleName(address), mil_on: own?.value?.mil_on ?? null, reports_monitors: own?.value?.reports_monitors ?? null, ...errorsOf({ mil_on: own?.error }) };
      });
      const dieselMonitors = (b[1] & 0x08) !== 0;
      const monitors = monitorBits(b, dieselMonitors, "not_supported");
      const states = Object.entries(monitors);
      const supported = states.filter(([, state]) => state !== "not_supported");
      // PID 41: the same monitors for the current drive cycle only. Optional: many cars do not answer it.
      let thisDriveCycle: Record<string, unknown> | null = null;
      let thisDriveCycleError: string | undefined;
      try {
        const cycle = await session.elm.obd("0141", "4141");
        requireBytes(cycle, 4, "0141");
        const current = monitorBits(cycle, dieselMonitors, "not_enabled");
        // Only monitors the vehicle supports at all; the rest stay in readiness_monitors as not_supported.
        for (const name of Object.keys(current)) if (monitors[name] === "not_supported") delete current[name];
        const enabled = Object.entries(current).filter(([, state]) => state !== "not_enabled");
        thisDriveCycle = {
          monitors: current,
          enabled_count: enabled.length,
          complete_count: enabled.filter(([, state]) => state === "complete").length,
          incomplete_monitors: enabled.filter(([, state]) => state === "incomplete").map(([name]) => name),
        };
      } catch (err) {
        thisDriveCycleError = err instanceof NoDataError
          ? "Not available: this vehicle did not answer the drive-cycle monitor status (PID 41)."
          : String(err instanceof Error ? err.message : err);
      }
      // PID 1C (OBD standard) and PID 51 (fuel type): optional, and a code from a table rather than a number.
      const coded = async <T>(pid: string, decode: (code: number) => T): Promise<T | null> => {
        try {
          const bytes = await session.elm.obd(`01${pid}`, `41${pid}`);
          requireBytes(bytes, 1, `01${pid}`);
          return decode(bytes[0]);
        } catch {
          return null; // Not answered or not readable: unknown, never guessed.
        }
      };
      const obdStandard = await coded("1C", decodeObdStandard);
      const fuelType = await coded("51", decodeFuelType);
      // Until about 2007 the bit for a diesel was reserved and always 0. So 0 alone does not mean petrol: the fuel has to
      // say so, or an ignition timing (PID 0E), which a diesel normally does not report.
      let engineType: EngineType | undefined = dieselMonitors ? "compression_ignition" : engineFor(fuelType?.code);
      if (!engineType && (await sensors.modulesWith("0E").catch(() => [])).length > 0) engineType = "spark_ignition";
      // PID 03 (fuel system status): optional as well, two bytes, one per fuel system.
      let fuelSystemStatus: FuelSystemStatus | null = null;
      try {
        const bytes = await session.elm.obd("0103", "4103");
        requireBytes(bytes, 2, "0103");
        fuelSystemStatus = decodeFuelSystemStatus(bytes[0], bytes[1]);
      } catch {
        // Not answered or not readable: unknown, never guessed.
      }
      // PID 13 or 1D (which oxygen sensor locations are fitted): optional.
      const oxygenSensors = await readOxygenSensors();
      return wrap({
        mil_on: anyOn(modules.map(m => m.mil_on)),
        engine_type: engineType ?? null,
        ...(engineType ? {} : { engine_type_note: "Nothing in the answers of this car shows whether it has a petrol or a diesel engine. A diesel from before about 2007 looks like a petrol car here." }),
        obd_standard: obdStandard,
        fuel_type: fuelType,
        fuel_system_status: fuelSystemStatus,
        oxygen_sensors: oxygenSensors,
        readiness_monitors: monitors,
        ...(["complete", "incomplete"].includes(monitors.ac_refrigerant) ? { ac_refrigerant_note: REFRIGERANT_NOTE } : {}),
        supported_count: supported.length,
        complete_count: supported.filter(([, state]) => state === "complete").length,
        incomplete_monitors: supported.filter(([, state]) => state === "incomplete").map(([name]) => name),
        this_drive_cycle: thisDriveCycle,
        ...(thisDriveCycleError ? { this_drive_cycle_error: thisDriveCycleError } : {}),
        ...(module ? { module, modules, note: `${SEVERAL_MODULES} Except for mil_on, all values are those of ${module}; monitors that other modules report (reports_monitors) are not shown.` } : {}),
      });
    } catch (err) {
      return fail(err);
    }
  };

  /** Everything for one report. An error instead when it was stopped, or when the connection was changed meanwhile: it could mix two cars. */
  const collectReport = async ({ pids, signal, progress }: CollectOptions = {}): Promise<{ report: Record<string, unknown> } | { failure: ReturnType<typeof fail> }> => {
    const { elm } = session;
    const begun = now();
    const late = () => now() - begun > reportSeconds * 1000;
    const startedAt = new Date().toISOString();
    const sections: Record<string, {
      collected_at: string;
      is_error: boolean;
      data: Record<string, unknown>;
    }> = {};
    // With the default sensors only: when a code listed in REPORT_ADDITIONS is present (evaporative
    // system, misfire, lean or rich mixture, bank 1 or bank 2 catalyst efficiency, coolant warm-up or thermostat, mass air flow sensor circuit, bank 1 or bank 2 oxygen sensor), also read its sensors, and keep them only if the car answers.
    const usesDefaults = !pids || pids.length === 0;
    let engineModule: unknown;
    const addedCodes: string[] = [];
    const matched = new Set<(typeof REPORT_ADDITIONS)[number]>();
    const additions = () => REPORT_ADDITIONS.filter(a => matched.has(a));
    // How the vehicle numbers its oxygen sensors: asked once, before the live data, and only when a matched entry depends on it.
    let additionLayout: "13" | "1D" | null | undefined;
    const needsLayout = () => additions().some(a => "pidsByLayout" in a);
    const addedPids = () => [...new Set(additions().flatMap(a => [...a.pids, ...("pidsByLayout" in a && additionLayout ? a.pidsByLayout[additionLayout] : [])]))];
    const readers = [
      ["read_dtcs", "trouble codes", readDtcs],
      ["read_permanent_dtcs", "permanent codes", readPermanentDtcs],
      ["read_freeze_frame", "freeze frame", () => readFreezeFrame(late)],
      ["read_live_data", "live data", async () => {
        if (needsLayout()) additionLayout = (await readOxygenSensors())?.pid ?? null;
        return readLiveData({ pids: usesDefaults ? [...DEFAULT_PIDS, ...addedPids(), ...SINCE_CLEAR] : pids }, late);
      }],
      ["read_readiness", "readiness monitors", readReadiness],
    ] as const;
    const stopped = () => ({ failure: fail(new Error("The report was stopped before it was complete, so it was not kept.")) });
    for (const [i, [name, title, read]] of readers.entries()) {
      if (signal?.aborted) return stopped(); // before the first part, too: then there is nothing to tell any more
      await progress?.(i + 1, readers.length, name, `Reading ${title} (${i + 1} of ${readers.length})`);
      const result = late() ? fail(new Error(NO_TIME)) : await read();
      // Never keep or save a report the user stopped, or one of two cars.
      if (session.elm !== elm) return { failure: fail(new Error(SWITCHED)) };
      if (signal?.aborted) return stopped();
      const data: Record<string, unknown> = JSON.parse(result.content[0].text);
      // Something in this part is missing because the connection broke, and not because the car has no such value.
      if (connectionBroke(result.content[0].text)) data.reason = "lost";
      // Source can contain the local serial path or adapter's network address.
      // Keep it out of a report intended for sharing with a workshop.
      delete data.source;
      // The report says once whether it is simulated; per-section copies only cost tokens.
      delete data.simulated;
      if (data.note === MOCK_NOTE) delete data.note;
      engineModule ??= data.engine_module; // the same in every section, so the report says this once, too
      delete data.engine_module;
      if (usesDefaults && (name === "read_dtcs" || name === "read_permanent_dtcs")) {
        for (const key of ["stored_dtcs", "stored_dtcs_incomplete", "pending_dtcs", "permanent_dtcs"]) {
          const list = data[key];
          if (!Array.isArray(list)) continue;
          for (const code of list) {
            const addition = typeof code === "string" ? REPORT_ADDITIONS.find(a => a.codes.test(code)) : undefined;
            if (!addition) continue;
            matched.add(addition);
            if (!addedCodes.includes(code)) addedCodes.push(code);
          }
        }
      }
      if (name === "read_live_data" && usesDefaults && data.live_data && typeof data.live_data === "object") {
        const live = data.live_data as Record<string, { value?: unknown; error?: string }>;
        for (const sensor of SINCE_CLEAR) {
          const { error = "" } = live[sensor] ?? {};
          if (error && error !== NO_TIME && !connectionBroke(error)) delete live[sensor]; // many older cars do not count this
        }
      }
      if (name === "read_live_data" && matched.size > 0 && data.live_data && typeof data.live_data === "object") {
        const live = data.live_data as Record<string, { value?: unknown; error?: string }>;
        const answered: string[] = [];
        const notAnswered: string[] = [];
        for (const sensor of addedPids()) {
          const { error = "" } = live[sensor] ?? {};
          if (live[sensor] && "value" in live[sensor]) answered.push(sensor);
          else if (error !== NO_TIME && !connectionBroke(error)) { // a sensor that was not asked has not failed to answer
            notAnswered.push(sensor);
            delete live[sensor];
          }
        }
        data.added_for_codes = {
          codes: addedCodes,
          sensors: answered,
          not_answered: notAnswered,
          note: `Read in addition to the default sensors because ${additions().map(a => a.because).join(" and ")} is present. ${additions().map(a => a.caution).join(" ")} Sensors under not_answered were left out: many cars do not report them.${needsLayout() && additionLayout === null ? " The car did not answer how it numbers its oxygen sensors (PID 13 or 1D), so the bank 2 oxygen sensor voltages were not asked for." : ""}`,
        };
      }
      sections[name] = {
        collected_at: new Date().toISOString(),
        is_error: "isError" in result && result.isError === true,
        data,
      };
    }
    return {
      report: {
        started_at: startedAt,
        completed_at: new Date().toISOString(),
        simulated: session.mock,
        ...(engineModule ? { engine_module: engineModule } : {}),
        sections,
        notes: [
          ...(session.mock ? [MOCK_NOTE] : []),
          "Collection times describe this read session. Freeze-frame values were recorded earlier by the vehicle; live values are read sequentially.",
          "Keep null values, section errors and per-sensor errors as unknown or unavailable. A trouble code alone does not identify a failed part.",
        ],
      },
    };
  };

  /** `more`: what else to say when the adapter answers. */
  const connectionStatus = async (more: () => Record<string, unknown> = () => ({})) => {
    try {
      const identity = await session.elm.at("ATI");
      const voltage = await session.elm.at("ATRV");
      if (!identity || /^(\?|ERROR|NO DATA|STOPPED|UNABLE TO CONNECT)$/i.test(identity)) {
        throw new Error(`Invalid adapter identity: ${identity || "(empty)"}`);
      }
      const voltageValid = /^\d+(?:\.\d+)?\s*V$/i.test(voltage);
      return wrap({
        connected: true,
        adapter: identity,
        ...aboutAdapter(identity),
        vehicle_communication: "not_checked",
        battery_voltage: voltageValid ? voltage : null,
        ...(!voltageValid ? { battery_voltage_note: "Voltage unavailable or unsupported by this adapter." } : {}),
        ...more(),
      });
    } catch (err) {
      return fail(err);
    }
  };

  const readSupportedPids = async () => {
    const result = await discoverSupportedPids(session.elm);
    // Discovery stops at the first range that fails, so an error in the first one means that nothing was read:
    // name the cause at the top, as other tools do.
    const error = result.blocks[0].error;
    const hint = error && errorHint(error, session.elm.describe());
    return { ...wrap({ ...(error ? { error } : {}), ...(hint ? { hint } : {}), ...result }), ...(!result.complete ? { isError: true } : {}) };
  };

  /**
   * The protocol number (ATDPN); the adapter finds the vehicle's protocol on the first request. Some adapters never tell
   * it. The headers of the answer to that request then show at least the kind of protocol.
   */
  const findProtocol = async (send: (cmd: string) => Promise<string[]>) => {
    let protocol = protocolNumber(await send("ATDPN"));
    if (!protocol) {
      let answer: string[] = [];
      try {
        answer = await send("0100");
      } catch (err) {
        if (!(err instanceof NoDataError)) throw err;
      }
      protocol = protocolNumber(await send("ATDPN")) ?? protocolKind(answer);
    }
    return protocol;
  };

  const readEcuInfo = async () => {
    try {
      const result = await session.elm.withHeaders(async send => {
        const protocol = await findProtocol(send);
        if (!protocol) {
          return { supported: false, modules: [], note: "The adapter has not found the vehicle's protocol, so module information could not be read. Check that the ignition is on, then try read_dtcs." };
        }
        const can = CAN_PROTOCOLS[protocol];
        if (!can) {
          return { supported: false, protocol: protocolName(protocol), modules: [], note: "Module information is read only on CAN vehicles (most cars from 2008 on). This vehicle uses an older protocol, so it is reported as not supported rather than guessed." };
        }
        let support: Map<string, number[] | Error>;
        try {
          support = reassembleByHeader(await send("0900"), can.headerHexDigits);
        } catch (err) {
          if (err instanceof NoDataError) {
            return { supported: false, protocol: can.name, modules: [], note: "No module answered the request for supported vehicle information (mode 09 PID 00)." };
          }
          throw err;
        }
        type Module = { address: string; supports: Set<number>; info: Record<string, unknown>; not_supported: string[]; errors: Record<string, string> };
        const modules = new Map<string, Module>();
        for (const [address, payload] of [...support].sort(([a], [b]) => a.localeCompare(b))) {
          const module: Module = { address, supports: new Set(), info: {}, not_supported: [], errors: {} };
          if (payload instanceof Error) module.errors.supported_information = payload.message;
          else if (!isNegative(payload)) {
            try {
              module.supports = supportedInfoPids(payload);
            } catch (err) {
              module.errors.supported_information = err instanceof Error ? err.message : String(err);
            }
          }
          modules.set(address, module);
        }
        const fields = [
          { pid: 0x0a, cmd: "090A", field: "name", parse: ecuName },
          { pid: 0x04, cmd: "0904", field: "calibration_ids", parse: calibrationIds },
          { pid: 0x06, cmd: "0906", field: "calibration_verification_numbers", parse: calibrationVerificationNumbers },
        ] as const;
        for (const { pid, cmd, field, parse } of fields) {
          const asked = [...modules.values()].filter(m => m.supports.has(pid));
          for (const m of modules.values()) if (!m.supports.has(pid) && !m.errors.supported_information) m.not_supported.push(field);
          if (asked.length === 0) continue;
          let answers: Map<string, number[] | Error>;
          try {
            answers = reassembleByHeader(await send(cmd), can.headerHexDigits);
          } catch (err) {
            const message = err instanceof NoDataError ? "advertised this information but did not answer" : (err instanceof Error ? err.message : String(err));
            for (const m of asked) m.errors[field] = message;
            continue;
          }
          for (const m of asked) {
            const payload = answers.get(m.address);
            if (!payload) m.errors[field] = "advertised this information but did not answer";
            else if (payload instanceof Error) m.errors[field] = payload.message;
            else if (isNegative(payload)) m.not_supported.push(field);
            else {
              try {
                m.info[field] = parse(payload);
              } catch (err) {
                m.errors[field] = err instanceof Error ? err.message : String(err);
              }
            }
          }
        }
        return {
          supported: true,
          protocol: can.name,
          modules: [...modules.values()].map(m => ({
            address: m.address,
            ...m.info,
            ...(m.not_supported.length ? { not_supported: m.not_supported } : {}),
            ...(Object.keys(m.errors).length ? { errors: m.errors } : {}),
          })),
          note: "Calibration IDs name the software version in each module; a workshop can check them against the manufacturer's software updates. Calibration verification numbers are checksums of that software: only the manufacturer's reference values can tell whether it was changed, so do not conclude from them that a module was modified or tuned. Fields a module did not advertise are listed as not_supported.",
        };
      });
      return wrap(result);
    } catch (err) {
      return fail(err);
    }
  };

  const readMonitorTests = async ({ monitor }: { monitor?: string } = {}) => {
    try {
      const result = await session.elm.withHeaders(async send => {
        const protocol = await findProtocol(send);
        if (!protocol) {
          return { supported: false, modules: [], note: "The adapter has not found the vehicle's protocol, so monitor tests could not be read. Check that the ignition is on, then try read_dtcs." };
        }
        const can = CAN_PROTOCOLS[protocol];
        if (!can) {
          return { supported: false, protocol: protocolName(protocol), modules: [], note: "Monitor test results are read only on CAN vehicles (most cars from 2008 on), where their layout is standard. This vehicle uses an older protocol, so they are reported as not supported rather than guessed." };
        }
        type Module = { address: string; mids: Set<number>; tests: MonitorTest[]; errors: Record<string, string> };
        const modules = new Map<string, Module>();
        const module = (address: string) => {
          if (!modules.has(address)) modules.set(address, { address, mids: new Set(), tests: [], errors: {} });
          return modules.get(address)!;
        };
        const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
        // Support ranges: every module answers 0600; later ranges only where a module advertised them.
        for (const base of SUPPORT_MIDS) {
          const asked = base === 0 ? null : [...modules.values()].filter(m => m.mids.has(base));
          if (asked && asked.length === 0) break;
          let answers: Map<string, number[] | Error>;
          try {
            answers = reassembleByHeader(await send(`06${hex(base)}`), can.headerHexDigits);
          } catch (err) {
            if (base === 0 && err instanceof NoDataError) {
              return { supported: false, protocol: can.name, modules: [], note: "No module answered the request for supported monitor tests (Mode 06), so this vehicle may not provide them." };
            }
            if (base === 0) throw err;
            const message = err instanceof NoDataError ? "advertised more monitor tests but did not answer" : (err instanceof Error ? err.message : String(err));
            for (const m of asked!) m.errors[`support_${hex(base)}`] = message;
            break;
          }
          for (const m of asked ?? []) if (!answers.has(m.address)) m.errors[`support_${hex(base)}`] = "advertised more monitor tests but did not answer";
          for (const [address, payload] of answers) {
            if (asked && !asked.some(m => m.address === address)) continue;
            const m = module(address);
            if (payload instanceof Error) m.errors[`support_${hex(base)}`] = payload.message;
            else if (!isNegative06(payload)) {
              try {
                for (const mid of supportedMids(payload, base)) m.mids.add(mid);
              } catch (err) {
                m.errors[`support_${hex(base)}`] = err instanceof Error ? err.message : String(err);
              }
            }
          }
        }
        const wanted = new Set<number>();
        for (const m of modules.values()) {
          for (const mid of m.mids) {
            if (SUPPORT_MIDS.includes(mid)) continue;
            if (!monitor || monitor === "all" || describeMid(mid).group === monitor) wanted.add(mid);
          }
        }
        for (const mid of [...wanted].sort((a, b) => a - b)) {
          const asked = [...modules.values()].filter(m => m.mids.has(mid));
          let answers: Map<string, number[] | Error>;
          try {
            answers = reassembleByHeader(await send(`06${hex(mid)}`), can.headerHexDigits);
          } catch (err) {
            const message = err instanceof NoDataError ? "advertised this monitor but did not answer" : (err instanceof Error ? err.message : String(err));
            for (const m of asked) m.errors[hex(mid)] = message;
            continue;
          }
          for (const m of asked) {
            const payload = answers.get(m.address);
            if (!payload) m.errors[hex(mid)] = "advertised this monitor but did not answer";
            else if (payload instanceof Error) m.errors[hex(mid)] = payload.message;
            else if (!isNegative06(payload)) {
              try {
                m.tests.push(...parseMonitorTests(payload, mid));
              } catch (err) {
                m.errors[hex(mid)] = err instanceof Error ? err.message : String(err);
              }
            }
          }
        }
        const list = [...modules.values()].sort((a, b) => a.address.localeCompare(b.address));
        const all = list.flatMap(m => m.tests.map(t => ({ address: m.address, ...t })));
        const misfire = all.filter(t => t.result === "counts");
        const cylinders = new Map<string, Record<string, unknown>>();
        for (const t of misfire) {
          const key = `${t.address} ${t.mid}`;
          const entry = cylinders.get(key) ?? { address: t.address, monitor: t.monitor };
          entry[t.tid === "0B" ? "average_last_10_drives" : "this_or_last_drive"] = t.value;
          cylinders.set(key, entry);
        }
        return {
          supported: true,
          protocol: can.name,
          ...(monitor && monitor !== "all" ? { monitor } : {}),
          failed_tests: all.filter(t => t.result === "fail"),
          counts: {
            pass: all.filter(t => t.result === "pass").length,
            fail: all.filter(t => t.result === "fail").length,
            not_run: all.filter(t => t.result === "not_run").length,
          },
          ...(cylinders.size ? { misfire_counts: [...cylinders.values()] } : {}),
          modules: list.map(m => ({
            address: m.address,
            tests: m.tests.filter(t => t.result !== "counts"),
            ...(Object.keys(m.errors).length ? { errors: m.errors } : {}),
          })),
          note: "Each test passes when its value is between min and max as the car itself judges; this is the car's own self-test, not an independent measurement. A test with value, min and max all zero has usually not run since codes were cleared or the battery was disconnected. Tests marked manufacturer_defined have a meaning and unit that only the manufacturer's information gives; unit null with scaling unknown means the numbers are raw. A failed test points to a system, not to a part that must be replaced.",
        };
      });
      return wrap(result);
    } catch (err) {
      return fail(err);
    }
  };

  return { asText, wrap, fail, sensors, aboutAdapter, connectionStatus, readSupportedPids, readDtcs, readPermanentDtcs, readOxygenSensors, readLiveData, readFreezeFrame, readReadiness, readEcuInfo, readMonitorTests, collectReport };
}
