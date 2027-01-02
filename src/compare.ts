import { usualRole } from "./modules.js";
import { PID_BY_NAME } from "./pids.js";
import { engineFor, REFRIGERANT_NOTE } from "./vehicle-info.js";

/**
 * Compare two read_diagnostic_report results: before and after a test drive,
 * a repair or a few days of driving. Pure computation on reports already
 * collected; nothing here contacts the adapter or the vehicle.
 *
 * Only well-formed values are copied into the result (trouble codes, known
 * sensor and monitor names, numbers, ISO timestamps), so a report pasted back
 * by the user cannot carry free text into the comparison.
 */

export type Report = Record<string, unknown>;

const MONITORS = [
  "misfire",
  "fuel_system",
  "components",
  "catalyst",
  "heated_catalyst",
  "evaporative_system",
  "secondary_air_system",
  "ac_refrigerant",
  "oxygen_sensor",
  "oxygen_sensor_heater",
  "egr_system",
  "nmhc_catalyst",
  "nox_scr",
  "boost_pressure",
  "exhaust_gas_sensor",
  "pm_filter",
  "egr_vvt_system",
] as const;
const MONITOR_STATES = new Set(["complete", "incomplete", "not_supported"]);
/**
 * The car's own test that looks for the fault behind a code, by the number of the code. Only tests that run once in a while are here:
 * when one of them is complete, the car has looked at that part since its codes were cleared. Misfire, fuel mixture and single
 * components are watched all the time, and cars report those three as complete at once, so they say nothing about a repair
 * (California's inspection ignores them, too: https://www.bar.ca.gov/obd-test-reference). Circuit codes of the vapor, EGR and secondary
 * air systems are left out as well: the car finds those without the test, which can take weeks.
 */
const TEST_OF_CODE: Array<[RegExp, Array<(typeof MONITORS)[number]>]> = [
  [/^P04[23][0-2]$/, ["catalyst"]],
  [/^P04(?:4[0126]|5[5-7]|9[67])$/, ["evaporative_system"]],
  [/^P04(?:1[01]|9[12])$/, ["secondary_air_system"]],
  [/^P040[0124]$/, ["egr_system", "egr_vvt_system"]],
  [/^P01(?:35|41|47|55|61|67)$|^P00(?:3[0-26-8]|4[2-4]|5\d|6[0-4])$/, ["oxygen_sensor_heater"]],
  [/^P01(?:3[0-46-9]|4[02-6]|5[0-46-9]|6[02-6])$/, ["oxygen_sensor"]],
  [/^P200[23]$/, ["pm_filter"]],
  [/^P20E[EF]$/, ["nox_scr"]],
];
/**
 * For a code without such a test, driving has to do: from here on, we call it a good sign that the code has not come back. California uses the
 * same numbers, 15 warm-ups and 200 miles since the codes were cleared, to stop failing a car for a permanent code (same page).
 */
const DRIVEN_ENOUGH = { warmups: 15, km: 322 };
const CODE = /^[PCBU][0-3][0-9A-F]{3}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
/** Largest saved report accepted as earlier_report_json. */
export const MAX_SAVED_REPORT_CHARS = 200_000;

type Section = { is_error: boolean; data: Record<string, unknown> };
type Known<T> = { known: true; value: T; from?: string } | { known: false; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function section(report: Report, name: string, label: string): Known<Record<string, unknown>> {
  const sections = isObject(report.sections) ? report.sections : {};
  const raw = sections[name];
  if (!isObject(raw) || !isObject(raw.data)) return { known: false, reason: `the ${label} report has no ${name} section` };
  const sec = raw as Section;
  if (sec.is_error === true) return { known: false, reason: `${name} failed in the ${label} report` };
  return { known: true, value: sec.data };
}

/**
 * The control modules that gave a value, when the car has several. Two reports are compared only if the same ones did:
 * what a module says that was silent in the other report is neither new nor gone.
 */
const sources = (data: Record<string, unknown>, key: string) =>
  (Array.isArray(data.modules) ? data.modules : []).filter(m => isObject(m) && m[key] !== null && m[key] !== undefined).map(m => String(m.address)).sort().join();
/**
 * Without names, the only module that answered stands for the car. That is the engine, so it is the same as when only the engine is named.
 * Two different names are never the same: some cars have two engine modules.
 */
const sameSources = (a = "", b = "") => a === b || ((a === "" || b === "") && usualRole(a || b) === "engine");
const OTHER_MODULES_ANSWERED = { status: "unknown" as const, reason: "not the same control modules answered in both reports" };

function codeList(report: Report, key: "stored_dtcs" | "pending_dtcs" | "permanent_dtcs", label: string): Known<string[]> {
  const sec = section(report, key === "permanent_dtcs" ? "read_permanent_dtcs" : "read_dtcs", label);
  if (!sec.known) return sec;
  const list = sec.value[key];
  const sent = sec.value.stored_dtcs_incomplete;
  if (key === "stored_dtcs" && Array.isArray(sent)) {
    const codes = sent.filter((c): c is string => typeof c === "string" && CODE.test(c));
    return { known: false, reason: `the list of stored codes in the ${label} report is not complete: the car counted more than it sent (${codes.join(", ") || "none"})` };
  }
  if (!Array.isArray(list)) {
    return { known: false, reason: key === "permanent_dtcs"
      ? `the car did not answer the permanent code request in the ${label} report, or does not support it`
      : `the ${label} report has no data for ${key} (the adapter returned no answer)` };
  }
  const codes = list.filter((c): c is string => typeof c === "string" && CODE.test(c));
  if (codes.length !== list.length) return { known: false, reason: `the ${label} report has malformed ${key}` };
  return { known: true, value: [...new Set(codes)], from: sources(sec.value, key) };
}

function milState(report: Report, label: string): Known<boolean> {
  for (const name of ["read_dtcs", "read_readiness"]) {
    const sec = section(report, name, label);
    if (sec.known && typeof sec.value.mil_on === "boolean") return { known: true, value: sec.value.mil_on, from: sources(sec.value, "mil_on") };
  }
  return { known: false, reason: `the ${label} report has no warning light state` };
}

function freezeFrameCode(report: Report, label: string): Known<string | null> {
  const sec = section(report, "read_freeze_frame", label);
  if (!sec.known) return sec;
  const frame = sec.value.freeze_frame;
  if (frame === null) {
    // "No freeze frame stored." is a confirmed answer; "Freeze frame unavailable" is not.
    const note = typeof sec.value.note === "string" ? sec.value.note : "";
    return /^No freeze frame stored/.test(note)
      ? { known: true, value: null }
      : { known: false, reason: `the vehicle did not answer the freeze frame request in the ${label} report` };
  }
  if (isObject(frame) && typeof frame.dtc === "string" && CODE.test(frame.dtc)) return { known: true, value: frame.dtc };
  return { known: false, reason: `the ${label} report has a malformed freeze frame` };
}

function monitors(report: Report, label: string): Known<Record<string, string>> {
  const sec = section(report, "read_readiness", label);
  if (!sec.known) return sec;
  const raw = sec.value.readiness_monitors;
  if (!isObject(raw)) return { known: false, reason: `the ${label} report has no readiness monitors` };
  const out: Record<string, string> = {};
  for (const name of MONITORS) {
    const state = raw[name];
    if (typeof state === "string" && MONITOR_STATES.has(state)) out[name] = state;
  }
  return Object.keys(out).length > 0 ? { known: true, value: out } : { known: false, reason: `the ${label} report has no readable readiness monitors` };
}

/**
 * What a car always reports the same way. A difference means that the reports probably come from two cars, for example
 * two that are for sale, or the user's own car from the history folder. Only the names of the differences are returned.
 */
function carDifferences(earlier: Report, later: Report): string[] {
  const [a, b] = [section(earlier, "read_readiness", "earlier"), section(later, "read_readiness", "later")];
  if (!a.known || !b.known) return [];
  const code = (v: unknown) => (isObject(v) && typeof v.code === "number" ? v.code : null);
  // Up to v0.9.0, a report says "spark_ignition" for every car that does not set the bit for a diesel, and older diesels
  // never set it. So the word proves nothing without the fuel that the car reports.
  const engine = (data: Record<string, unknown>) => (data.engine_type === "compression_ignition" ? data.engine_type : engineFor(code(data.fuel_type) ?? undefined) ?? null);
  const sensors = (v: unknown) => (isObject(v) && Array.isArray(v.present) ? `${v.pid} ${v.present.join()}` : null);
  const supported = (v: unknown) => (isObject(v) ? MONITORS.filter(name => v[name] === "complete" || v[name] === "incomplete").join() : null);
  const facts: Array<[string, (data: Record<string, unknown>) => unknown]> = [
    ["engine type", engine],
    ["OBD standard", data => code(data.obd_standard)],
    ["oxygen sensors", data => sensors(data.oxygen_sensors)],
    ["supported monitors", data => supported(data.readiness_monitors)],
  ];
  return facts.filter(([, read]) => read(a.value) !== null && read(b.value) !== null && read(a.value) !== read(b.value)).map(([name]) => name);
}

/**
 * Live readings by sensor name: a number, or null when that read failed, with the control module that gave it if the car has
 * several. Unknown names are dropped. A sensor one report did not read at all is filled in as null by compareReports.
 */
function liveValues(report: Report): Record<string, { value: number | null; module?: unknown }> | null {
  const sections = isObject(report.sections) ? report.sections : {};
  const raw = sections.read_live_data;
  if (!isObject(raw) || !isObject(raw.data) || !isObject(raw.data.live_data)) return null;
  const out: Record<string, { value: number | null; module?: unknown }> = {};
  for (const [name, entry] of Object.entries(raw.data.live_data)) {
    if (!PID_BY_NAME.has(name)) continue;
    out[name] = isObject(entry) && typeof entry.value === "number" && Number.isFinite(entry.value) ? { value: entry.value, module: entry.module } : { value: null };
  }
  return out;
}

/** What one report says, part by part, to put two of them side by side. `null`: it does not say it, or not to its end. */
export function factsOf(report: Report) {
  const known = <T>(part: Known<T>) => (part.known ? part.value : null);
  return {
    ...describe(report),
    mil_on: known(milState(report, "")),
    stored: known(codeList(report, "stored_dtcs", "")), pending: known(codeList(report, "pending_dtcs", "")), permanent: known(codeList(report, "permanent_dtcs", "")),
    /** Codes that it names although the list is not whole. */
    some: { stored: storedIn(report), pending: pendingIn(report), permanent: permanentIn(report) },
    monitors: known(monitors(report, "")) ?? {},
    live: Object.fromEntries(Object.entries(liveValues(report) ?? {}).map(([name, { value }]) => [name, value])),
  };
}

function describe(report: Report, number?: number) {
  return {
    ...(number !== undefined ? { report_number: number } : {}),
    started_at: typeof report.started_at === "string" && ISO_TIME.test(report.started_at) ? report.started_at : null,
    simulated: typeof report.simulated === "boolean" ? report.simulated : null,
  };
}

/** Every code that a report names in these lists, also in the list of a single control module and in one that is not complete. */
function named(report: Report, name: string, ...keys: string[]): string[] {
  const sec = section(report, name, "");
  if (!sec.known) return [];
  const rows = [sec.value, ...(Array.isArray(sec.value.modules) ? sec.value.modules : [])].filter(isObject);
  return [...new Set(rows.flatMap(row => keys.flatMap(key => (Array.isArray(row[key]) ? row[key] as unknown[] : []))))].filter((c): c is string => typeof c === "string" && CODE.test(c));
}
const storedIn = (report: Report) => named(report, "read_dtcs", "stored_dtcs", "stored_dtcs_incomplete");
const pendingIn = (report: Report) => named(report, "read_dtcs", "pending_dtcs");
const permanentIn = (report: Report) => named(report, "read_permanent_dtcs", "permanent_dtcs");
/** All codes of a report, each one once. */
export const codesOf = (report: Report): string[] => [...new Set([...storedIn(report), ...pendingIn(report), ...permanentIn(report)])];

export interface CodeSince {
  code: string;
  /** Where the later report has it. "unknown": a list that could hold it was not read to its end. */
  now: "stored" | "pending" | "permanent" | "gone" | "unknown";
  /**
   * "again": it is there. "open": it is gone, but nobody can say yet whether the fault is, too. "quiet": the car has looked again, or was
   * driven enough, and has not found it. "confirmed": the car itself has taken back its permanent code. None of them is a proof.
   */
  state: "again" | "open" | "quiet" | "confirmed" | "unknown";
  /** The car's own test for this kind of fault, if this car has one that shows whether it has run. */
  self_test?: { monitor: string; state: string };
}

/**
 * What has become of these codes, for example after a repair: those of an earlier report, or ones that somebody knows from a bill. A code that is
 * gone only says that somebody has cleared it. Whether the fault has gone, too, shows when the car has looked at that part again.
 */
export function codesSince(codes: string[], later: Report, earlier?: Report): CodeSince[] {
  const [stored, pending, permanent] = [storedIn(later), pendingIn(later), permanentIn(later)];
  const lists = [codeList(later, "stored_dtcs", "later"), codeList(later, "pending_dtcs", "later")];
  // A module that was silent this time may still have its code.
  const before = earlier ? [codeList(earlier, "stored_dtcs", "earlier"), codeList(earlier, "pending_dtcs", "earlier")] : [];
  const whole = lists.every((list, i) => list.known && (!before[i]?.known || sameSources(before[i].from, list.from)));
  const stay = codeList(later, "permanent_dtcs", "later"), tests = monitors(later, "later"), driven = sinceClear(later);
  const enough = driven.warmups !== null && driven.km !== null && driven.warmups >= DRIVEN_ENOUGH.warmups && driven.km >= DRIVEN_ENOUGH.km;
  return codes.map(code => {
    if (stored.includes(code) || pending.includes(code)) return { code, now: stored.includes(code) ? "stored" : "pending", state: "again" };
    if (!whole) return { code, now: "unknown", state: "unknown" };
    const monitor = tests.known ? TEST_OF_CODE.find(([codes]) => codes.test(code))?.[1].find(name => ["complete", "incomplete"].includes(tests.value[name])) : undefined;
    const test = monitor && tests.known ? { self_test: { monitor, state: tests.value[monitor] } } : {};
    if (permanent.includes(code)) return { code, now: "permanent", state: "open", ...test };
    const tested = monitor && tests.known ? tests.value[monitor] === "complete" : undefined;
    // By the rules, only a passed test takes a permanent code back. If that test has not finished, something else has: another control module, or its memory was written anew.
    const takenBack = stay.known && earlier !== undefined && permanentIn(earlier).includes(code) && tested !== false;
    return { code, now: "gone", state: takenBack ? "confirmed" : tested ?? enough ? "quiet" : "open", ...test };
  });
}

/** How much the car was driven since somebody cleared its codes, as far as it counts that. */
export function sinceClear(report: Report): { km: number | null; warmups: number | null } {
  const live = liveValues(report) ?? {};
  return { km: live.distance_since_clear?.value ?? null, warmups: live.warmups_since_clear?.value ?? null };
}

const round = (n: number) => Math.round(n * 100) / 100;
const list = (codes: string[]) => codes.join(", ");
/** Readiness monitors in a sentence. The key of one of them is an old name (see REFRIGERANT_NOTE). */
const monitorList = (names: string[]) => list(names.map(name => (name === "ac_refrigerant" ? `${name} [petrol particulate filter; on older cars A/C refrigerant]` : name)));

function diffCodes(a: Known<string[]>, b: Known<string[]>) {
  if (!a.known) return { status: "unknown" as const, reason: a.reason };
  if (!b.known) return { status: "unknown" as const, reason: b.reason };
  if (!sameSources(a.from, b.from)) return OTHER_MODULES_ANSWERED;
  return {
    status: "compared" as const,
    earlier: a.value,
    later: b.value,
    new: b.value.filter(c => !a.value.includes(c)),
    gone: a.value.filter(c => !b.value.includes(c)),
  };
}

/** What the states mean, in sentences. A code that is simply still there is no change, so nothing is said about it. */
function aboutCodes(codes: CodeSince[], { km, warmups }: { km: number | null; warmups: number | null }, cleared: boolean): string[] {
  const again = codes.filter(c => c.state === "again").map(c => c.code), gone = codes.filter(c => c.now === "gone");
  const tested = (state: CodeSince["state"]) => gone.filter(c => c.state === state && c.self_test).map(c => `${c.code} (${c.self_test!.monitor})`);
  const untested = (state: CodeSince["state"]) => gone.filter(c => c.state === state && !c.self_test).map(c => c.code);
  const driven = [km !== null && `${km} km`, warmups !== null && `${warmups} warm-up${warmups === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
  const sentence = (codes: string[], text: string) => (codes.length > 0 ? [`${list(codes)}: ${text}`] : []);
  return [
    ...sentence(cleared ? again : [], "there again although the codes were cleared in between, so the car has found this fault once more."),
    ...sentence(tested("open"), "the self-test in brackets has not finished since the codes were cleared, so the car has not looked at that part again, and it is too early to call the fault fixed. Some days of normal driving, then another report."),
    ...sentence(tested("quiet"), "the self-test in brackets is complete, so the car has looked at that part since its codes were cleared and has found no fault. A good sign, not a proof."),
    ...sentence(untested("open"), `no readiness monitor shows whether the car has looked for this fault again. What counts is driving without the code coming back${driven ? ` (so far ${driven} since the codes were cleared)` : ""}.`),
    ...sentence(untested("quiet"), `not back after ${driven} since the codes were cleared. A good sign, not a proof.`),
  ];
}

export interface CompareInput {
  report: Report;
  /** Session report number, when the report was collected in this session. */
  number?: number;
}

export function compareReports(earlierInput: CompareInput, laterInput: CompareInput) {
  const earlier = earlierInput.report;
  const later = laterInput.report;
  const e = describe(earlier, earlierInput.number);
  const l = describe(later, laterInput.number);
  const hoursBetween = e.started_at && l.started_at ? round((Date.parse(l.started_at) - Date.parse(e.started_at)) / 3_600_000) : null;

  const milE = milState(earlier, "earlier");
  const milL = milState(later, "later");
  const warningLight = milE.known && milL.known
    ? !sameSources(milE.from, milL.from) ? OTHER_MODULES_ANSWERED : { status: "compared" as const, earlier: milE.value, later: milL.value, changed: milE.value !== milL.value }
    : { status: "unknown" as const, reason: !milE.known ? milE.reason : (milL as { reason: string }).reason };

  const stored = diffCodes(codeList(earlier, "stored_dtcs", "earlier"), codeList(later, "stored_dtcs", "later"));
  const pending = diffCodes(codeList(earlier, "pending_dtcs", "earlier"), codeList(later, "pending_dtcs", "later"));
  const permanent = diffCodes(codeList(earlier, "permanent_dtcs", "earlier"), codeList(later, "permanent_dtcs", "later"));

  const ffE = freezeFrameCode(earlier, "earlier");
  const ffL = freezeFrameCode(later, "later");
  const freezeFrame = ffE.known && ffL.known
    ? { status: "compared" as const, earlier: ffE.value, later: ffL.value, changed: ffE.value !== ffL.value }
    : { status: "unknown" as const, reason: !ffE.known ? ffE.reason : (ffL as { reason: string }).reason };

  const monE = monitors(earlier, "earlier");
  const monL = monitors(later, "later");
  let readiness;
  if (monE.known && monL.known) {
    const becameComplete: string[] = [];
    const becameIncomplete: string[] = [];
    const stillIncomplete: string[] = [];
    const otherChanges: Array<{ monitor: string; earlier: string; later: string }> = [];
    for (const name of MONITORS) {
      const a = monE.value[name];
      const b = monL.value[name];
      if (!a || !b) continue;
      if (a === "incomplete" && b === "complete") becameComplete.push(name);
      else if (a === "complete" && b === "incomplete") becameIncomplete.push(name);
      else if (a === "incomplete" && b === "incomplete") stillIncomplete.push(name);
      else if (a !== b) otherChanges.push({ monitor: name, earlier: a, later: b });
    }
    readiness = {
      status: "compared" as const,
      became_complete: becameComplete,
      became_incomplete: becameIncomplete,
      still_incomplete: stillIncomplete,
      ...(otherChanges.length ? { support_changed: otherChanges } : {}),
    };
  } else {
    readiness = { status: "unknown" as const, reason: !monE.known ? monE.reason : (monL as { reason: string }).reason };
  }

  const liveE = liveValues(earlier) ?? {};
  const liveL = liveValues(later) ?? {};
  const liveData: Record<string, { unit: string; earlier: number | null; later: number | null; change: number | null; note?: string }> = {};
  for (const name of new Set([...Object.keys(liveE), ...Object.keys(liveL)])) {
    const { value: a, module: from } = liveE[name] ?? { value: null };
    const { value: b, module: to } = liveL[name] ?? { value: null };
    // When the engine was silent, another module can have given the value. Each one has its own counters, for example of the
    // distance since the codes were cleared, so the difference says nothing.
    const moduleId = (m: unknown) => (typeof m === "string" ? m : "");
    const others = a !== null && b !== null && !sameSources(moduleId(from), moduleId(to));
    liveData[name] = {
      unit: PID_BY_NAME.get(name)!.unit,
      earlier: a,
      later: b,
      change: a !== null && b !== null && !others ? round(b - a) : null,
      ...(others ? { note: "The two values are from different control modules, so their difference is no change." } : {}),
    };
  }

  const different = carDifferences(earlier, later);
  const observations: string[] = [];
  if (e.simulated !== null && l.simulated !== null && e.simulated !== l.simulated) {
    observations.push("One report comes from the simulated vehicle and the other does not, so their differences say nothing about the car.");
  } else {
    if (different.length > 0) {
      observations.push(`The reports do not seem to come from the same car (different: ${list(different)}). If they come from two cars, the differences below say nothing about either of them.`);
    }
  }
  if (hoursBetween !== null && hoursBetween < 0) {
    observations.push("The \"earlier\" report was collected after the \"later\" one; the changes below are described in the order given.");
  }
  const counterDrop = (["warmups_since_clear", "distance_since_clear", "time_since_clear"] as const)
    .filter(name => liveData[name]?.change !== null && liveData[name]?.change !== undefined && liveData[name].change! < 0);
  const gone = stored.status === "compared" ? stored.gone : [];
  const reset = readiness.status === "compared" ? readiness.became_incomplete : [];
  const codesGone = gone.length > 0;
  const lightWentOff = warningLight.status === "compared" && warningLight.earlier && !warningLight.later;
  const monitorsReset = reset.length > 0;
  const clearNoted = counterDrop.length > 0 || (monitorsReset && (codesGone || lightWentOff));
  if (counterDrop.length > 0) {
    observations.push(`${counterDrop.map(n => `${n} went down (${liveData[n].earlier} to ${liveData[n].later})`).join(" and ")}: trouble codes were cleared between the reports, by a scan tool, a battery disconnect or a repair. Ask what was done.`);
  } else if (monitorsReset && (codesGone || lightWentOff)) {
    observations.push(`Monitors were reset (${monitorList(reset)}) while codes disappeared or the warning light went off: this is consistent with codes being cleared between the reports (scan tool, battery disconnect or repair). Ask what was done.`);
  } else if (monitorsReset) {
    observations.push(`Monitors became incomplete: ${monitorList(reset)}. Monitors reset when codes are cleared or the battery is disconnected.`);
  }
  if (stored.status === "compared" && stored.new.length > 0) {
    observations.push(`New stored code(s): ${list(stored.new)}. The car confirmed a fault since the earlier report.`);
  }
  if (pending.status === "compared" && pending.new.length > 0) {
    observations.push(`New pending code(s): ${list(pending.new)}. The car detected a possible fault since the earlier report; a pending code is not confirmed yet and can become a stored code if it happens again.`);
  }
  // A stored code that is gone while the same code is still permanent: the car did not erase it by itself.
  const stillPermanent = permanent.status === "compared" ? gone.filter(c => permanent.later.includes(c)) : [];
  if (stillPermanent.length > 0) {
    observations.push(clearNoted
      ? `${list(stillPermanent)}: no longer stored but still a permanent code, so the car has not yet confirmed that the fault is fixed.`
      : `${list(stillPermanent)}: no longer stored but still a permanent code. This usually means codes were cleared (scan tool, battery disconnect or repair) and the car has not yet confirmed that the fault is fixed.`);
  }
  const goneUnexplained = gone.filter(c => !stillPermanent.includes(c));
  if (goneUnexplained.length > 0 && counterDrop.length === 0 && !monitorsReset) {
    observations.push(`Stored code(s) no longer reported: ${list(goneUnexplained)}. Under the OBD-II rules a car usually keeps a stored code for about 40 warm-ups after the fault stops, so if little driving happened in between, ask whether codes were cleared.`);
  }
  if (permanent.status === "compared" && permanent.gone.length > 0) {
    observations.push(`Permanent code(s) no longer reported: ${list(permanent.gone)}. The car's own monitor found that fault no longer present, which is how a repair is confirmed.`);
  }
  if (permanent.status === "compared" && permanent.new.length > 0) {
    observations.push(`New permanent code(s): ${list(permanent.new)}. The car turned the warning light on for this fault; clearing codes or disconnecting the battery does not remove it until the car confirms the repair.`);
  }
  const codes = codesSince(codesOf(earlier), later, earlier);
  observations.push(...aboutCodes(codes, sinceClear(later), counterDrop.length > 0));
  if (warningLight.status === "compared" && warningLight.changed) {
    observations.push(warningLight.later ? "The warning light came on since the earlier report." : "The warning light went off since the earlier report.");
  }
  if (readiness.status === "compared" && readiness.became_complete.length > 0) {
    observations.push(`Monitors completed since the earlier report: ${monitorList(readiness.became_complete)}.`);
  }
  if (freezeFrame.status === "compared" && freezeFrame.changed) {
    observations.push(freezeFrame.later
      ? `The freeze frame now belongs to ${freezeFrame.later}${freezeFrame.earlier ? ` (was ${freezeFrame.earlier})` : ""}.`
      : "The freeze frame stored in the earlier report is gone.");
  }
  const refrigerant = readiness.status === "compared" && [...readiness.became_complete, ...readiness.became_incomplete, ...readiness.still_incomplete, ...(readiness.support_changed ?? []).map(c => c.monitor)].includes("ac_refrigerant");
  const parts = { "warning light": warningLight, "stored codes": stored, "pending codes": pending, "permanent codes": permanent, "freeze frame": freezeFrame, "readiness monitors": readiness };
  const missing = Object.entries(parts).filter(([, part]) => part.status === "unknown").map(([name]) => name);
  if (observations.length === 0 && missing.length < Object.keys(parts).length) {
    observations.push("No change in the warning light, stored, pending or permanent codes, freeze frame or readiness monitors that both reports could show.");
  }
  if (missing.length > 0) {
    observations.push(`Not compared, because at least one report does not have it in full: ${list(missing)}. This is unknown, not unchanged.`);
  }

  return {
    earlier: e,
    later: l,
    hours_between: hoursBetween,
    ...(different.length > 0 ? { different_car: different } : {}),
    observations,
    codes,
    since_clear: { distance_km: sinceClear(later).km, warmups: sinceClear(later).warmups, cleared_between_reports: counterDrop.length > 0 },
    warning_light: warningLight,
    stored_dtcs: stored,
    pending_dtcs: pending,
    permanent_dtcs: permanent,
    freeze_frame_dtc: freezeFrame,
    readiness,
    live_data: liveData,
    notes: [
      "This compares observations from two reports; it is not a diagnosis. A section that failed or had no data is reported as unknown, never as a change.",
      "Live values depend on engine conditions. Compare them only when both reports were read in similar conditions, for example both at warm idle; null means that read failed or that report did not read the sensor (for example a sensor that is only added while a related code is present, see added_for_codes).",
      "Reports collected before permanent codes were part of the report (obd2-mcp 0.7.x) show permanent_dtcs as unknown.",
      ...(refrigerant ? [REFRIGERANT_NOTE] : []),
    ],
  };
}

/**
 * Parse a report the user saved earlier (the obd2://report/latest resource or a
 * read_diagnostic_report result). Returns an error message instead of throwing.
 */
export function parseSavedReport(text: string): { report: Report } | { error: string } {
  if (text.length > MAX_SAVED_REPORT_CHARS) return { error: `The saved report is too long (more than ${MAX_SAVED_REPORT_CHARS} characters).` };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: "The saved report is not valid JSON. Paste the whole report exactly as saved from obd2://report/latest or read_diagnostic_report." };
  }
  if (isObject(value) && value.available === false) {
    return { error: "This is the empty placeholder from obd2://report/latest: no report had been collected when it was saved." };
  }
  if (!isObject(value) || value.schema_version !== 1 || !isObject(value.sections)) {
    return { error: "This does not look like an obd2-mcp diagnostic report (schema_version 1 with sections)." };
  }
  const known = ["read_dtcs", "read_permanent_dtcs", "read_freeze_frame", "read_live_data", "read_readiness"].filter(name => name in (value as { sections: Record<string, unknown> }).sections);
  if (known.length === 0) return { error: "The saved report has none of the expected sections (read_dtcs, read_permanent_dtcs, read_freeze_frame, read_live_data, read_readiness)." };
  return { report: value };
}
