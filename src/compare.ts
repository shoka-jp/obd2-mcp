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
 * The tests of its own with which a car looks for the fault behind a code, by the number of the code (from memory of SAE J2012; makers can
 * differ). Only tests that run once in a while are here: when one is complete, the car has looked at that part since its codes were cleared.
 * Codes of one row are of one kind. Plain circuit faults of the vapor, EGR and secondary air systems, such as P0443, are left out: the car finds
 * those without the test, which can take weeks.
 */
const TESTS_OF_CODES: Array<{ codes: RegExp; monitors: Array<(typeof MONITORS)[number]> }> = [
  { codes: /^P04[23][0-2]$/, monitors: ["catalyst", "nmhc_catalyst"] },
  { codes: /^P04(?:3[EF]|4[0126]|5[5-7]|9[67])$|^P24(?:2[12]|5[01])$/, monitors: ["evaporative_system"] },
  { codes: /^P04(?:1[01]|9[12])$|^P244[0-7]$/, monitors: ["secondary_air_system"] },
  { codes: /^P04(?:0[0124]|2[EF])$|^P2457$/, monitors: ["egr_system", "egr_vvt_system"] },
  { codes: /^P01(?:35|41|47|55|61|67)$|^P00(?:3[0-26-8]|4[2-4]|5\d|6[0-4])$/, monitors: ["oxygen_sensor_heater", "exhaust_gas_sensor"] },
  { codes: /^P01(?:3[0-46-9A-F]|4[02-6A-F]|5[0-46-9A-D]|6[02-6])$|^P2(?:19[5-8]|27[0-7]|A0[0-5])$/, monitors: ["oxygen_sensor", "exhaust_gas_sensor"] },
  { codes: /^P200[23]$/, monitors: ["pm_filter", "ac_refrigerant"] },
  { codes: /^P20(?:0[01]|4F|7F|E[EF])$/, monitors: ["nox_scr"] },
  { codes: /^P0(?:234|299)$|^P2263$/, monitors: ["boost_pressure"] },
];
/**
 * Misfire and mixture are watched all the time, and most cars report these two as complete at once, so "complete" says nothing about a repair
 * (California's inspection ignores them, too: https://www.bar.ca.gov/obd-test-reference). Only "incomplete" does: then the car has hardly begun.
 */
const WATCHED: Array<{ codes: RegExp; monitors: Array<(typeof MONITORS)[number]> }> = [
  { codes: /^P03(?:0\d|1[0-46])$/, monitors: ["misfire"] },
  { codes: /^P017[0-5]$|^P21(?:7[7-9]|8[07-9]|9[0-4])$/, monitors: ["fuel_system"] },
];
/** A very small leak. On some cars, the test counts as complete after the part for larger leaks, so this one needs driving, too. */
const SMALL_LEAK = "P0456";
/** The amount of soot in a particulate filter. It is low after the work in any case, and comes back over hundreds of kilometers. */
const SOOT = /^P2(?:45[89]|463|42F)$/;
const SOOT_IS_BACK_KM = 2000; // our own guess, like the next one
/**
 * For a code without a test that shows something, driving has to do: from here on, we call it a good sign that the code has not come back. California uses
 * the same numbers, 15 warm-ups and 200 miles since the codes were cleared, to stop failing a car for a permanent code (same page). A car that does
 * not count its warm-ups needs more.
 */
const DRIVEN_ENOUGH = { km: 322, warmups: 15, km_alone: 1000 };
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

const SECTION_OF = { stored_dtcs: "read_dtcs", pending_dtcs: "read_dtcs", permanent_dtcs: "read_permanent_dtcs" } as const;
type CodeList = keyof typeof SECTION_OF;

function codeList(report: Report, key: CodeList, label: string): Known<string[]> {
  const sec = section(report, SECTION_OF[key], label);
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

/** What one report says, part by part, to put two of them side by side. `null`: it does not say it. */
export function factsOf(report: Report) {
  const known = <T>(part: Known<T>) => (part.known ? part.value : null);
  const list = (key: CodeList) => ({ codes: named(report, key), whole: saidBy(report, key).every(({ whole }) => whole) });
  return {
    ...describe(report),
    mil_on: known(milState(report, "")),
    stored: list("stored_dtcs"), pending: list("pending_dtcs"), permanent: list("permanent_dtcs"),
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

/** What a section says, for the car and for each of several control modules, also when it failed because one of them could not be read. */
function rowsOf(report: Report, name: string): Record<string, unknown>[] {
  const sections = isObject(report.sections) ? report.sections : {}, raw = sections[name], data = isObject(raw) && isObject(raw.data) ? raw.data : {};
  return [data, ...(Array.isArray(data.modules) ? data.modules : [])].filter(isObject);
}
/**
 * The codes that each control module names in such a list. `whole`: the list was read, and the car has sent everything that it counts. `silent`: no
 * answer, and no error either, as from an older car that has none. When a single module answers for the car, it has no address.
 */
function saidBy(report: Report, key: CodeList): Array<{ address: string; codes: string[]; whole: boolean; silent: boolean }> {
  const [car, ...modules] = rowsOf(report, SECTION_OF[key]);
  return (modules.length > 0 ? modules : [car]).map(row => {
    const sent = [row[key], row[`${key}_incomplete`]].flat(), codes = sent.filter((c): c is string => typeof c === "string" && CODE.test(c));
    return {
      address: typeof row.address === "string" ? row.address : "", codes, whole: Array.isArray(row[key]) && codes.length === sent.filter(c => c !== undefined).length,
      silent: row[key] === null && codes.length === 0 && car.reason !== "lost" && !(isObject(row.errors) && key in row.errors),
    };
  });
}
/** Every code that a report names in such a list, each one once. */
const named = (report: Report, key: CodeList): string[] => [...new Set(saidBy(report, key).flatMap(({ codes }) => codes))];
/** All codes of a report, each one once. */
export const codesOf = (report: Report): string[] => [...new Set([...named(report, "stored_dtcs"), ...named(report, "pending_dtcs"), ...named(report, "permanent_dtcs")])];

export interface CodeSince {
  code: string;
  /** Where the later report has it. "unknown": a list that could hold it was not read to its end. */
  now: "stored" | "pending" | "permanent" | "gone" | "unknown";
  /**
   * "again": it is there. "open": it is gone, but these readings cannot show whether the fault is, too. "quiet": the car has looked again, or was
   * driven enough, and has not found it. "confirmed": in addition, the car itself has taken back its permanent code. None of them is a proof.
   */
  state: "again" | "open" | "quiet" | "confirmed" | "unknown";
  /**
   * Why a code that is gone is still "open". "test": the car has not finished its own test of that part. "driving": it was not driven enough, as far as
   * it counts that. "same_kind": another code of the same kind is there, so the fault can have changed only its number. "soot": it is about the amount
   * of soot in a particulate filter, which is low for some time after the work in any case. "unclear": the self-tests were not read, or its freeze
   * frame is still there.
   */
  why?: "test" | "driving" | "same_kind" | "soot" | "unclear";
  /** The car's own test for this kind of fault, if this car has one that shows something. */
  self_test?: { monitor: string; state: string };
  /** Codes of the same kind that are there now. */
  same_kind?: string[];
}
export interface Driven {
  /** How far the car was driven and how often it warmed up. `null`: it does not count that, or the two readings cannot be compared. */
  km: number | null;
  warmups: number | null;
  /** Since its codes were cleared or, when nothing shows that they were, since the earlier report: what was driven before a repair proves nothing. */
  since: "clear" | "earlier_report";
  /** Enough that a fault would probably have shown up again. */
  enough: boolean;
  /** How much further until then. 0 without `enough`: it has to warm up some more times. `null`: nobody knows how far it was driven. */
  more_km: number | null;
}

const COUNTERS = { km: "distance_since_clear", warmups: "warmups_since_clear" } as const;
/** They have one or two bytes and stop at the end. From there on, nobody knows how much came on top. */
const COUNTER_ENDS: Record<string, number> = { distance_since_clear: 65_535, warmups_since_clear: 255 };
const moduleId = (m: unknown) => (typeof m === "string" ? m : "");
/**
 * These start at nought when somebody clears the codes. `both`: those that two reports have from the same control module, because each one has a
 * counter of its own. `down`: those that have gone down.
 */
function counters(earlier: Report, later: Report): { both: string[]; down: string[] } {
  const [a, b] = [liveValues(earlier) ?? {}, liveValues(later) ?? {}];
  const both = ["warmups_since_clear", "distance_since_clear", "time_since_clear"].filter(name =>
    typeof a[name]?.value === "number" && typeof b[name]?.value === "number" && sameSources(moduleId(a[name].module), moduleId(b[name].module)));
  return { both, down: both.filter(name => b[name].value! < a[name].value!) };
}
/**
 * What shows that the codes were cleared between two reports. `down`: the counters that have begun anew. `reset`: tests that were finished and are
 * open again, which a new battery does, too. `cleared`: true for the first; null when nobody can tell; false when the counters have gone on, as far as
 * they show it: whoever drives further than before since a clearing has higher numbers, too.
 */
function clearing(earlier: Report, later: Report) {
  const { both, down } = counters(earlier, later), [a, b] = [monitors(earlier, "earlier"), monitors(later, "later")];
  const reset = a.known && b.known ? MONITORS.filter(name => a.value[name] === "complete" && b.value[name] === "incomplete") : [];
  return { both, down, reset, cleared: down.length > 0 ? true : both.length === 0 || reset.length > 0 ? null : false };
}

export function drivenSince(later: Report, earlier?: Report): Driven {
  const live = liveValues(later) ?? {}, before = (earlier && liveValues(earlier)) ?? {}, { both, cleared, reset } = earlier ? clearing(earlier, later) : { both: [] as string[], cleared: true, reset: [] };
  const counted = Object.values(COUNTERS).some(name => typeof before[name]?.value === "number"), clear = cleared === true || (!counted && reset.length > 0);
  const count = (name: string) => (typeof live[name]?.value !== "number" ? null : clear ? live[name].value
    : both.includes(name) && before[name].value! < COUNTER_ENDS[name] ? live[name].value! - before[name].value! : null);
  const km = count(COUNTERS.km), warmups = count(COUNTERS.warmups), more_km = km === null ? null : Math.max(0, (warmups === null ? DRIVEN_ENOUGH.km_alone : DRIVEN_ENOUGH.km) - km);
  return { km, warmups, since: clear ? "clear" : "earlier_report", enough: more_km === 0 && (warmups === null || warmups >= DRIVEN_ENOUGH.warmups), more_km };
}

/**
 * What has become of these codes, for example after a repair: those of an earlier report, or ones that somebody knows from a bill. After a repair, a
 * workshop normally clears the codes, so that a code is gone says nothing by itself. What counts is whether the car has looked at that part again.
 */
export function codesSince(codes: string[], later: Report, earlier?: Report): CodeSince[] {
  const stored = named(later, "stored_dtcs"), pending = named(later, "pending_dtcs"), permanent = named(later, "permanent_dtcs");
  const before = (key: CodeList) => (earlier ? saidBy(earlier, key) : []), had = (key: CodeList, code: string) => before(key).filter(({ codes }) => codes.includes(code)).map(({ address }) => address);
  /**
   * Whether the control modules `who`, which had the code, have sent this list now; for a code that nobody had, such as one from a bill, all of them.
   * "no": one that is silent this time may still have it. "silent": it is one that never sends an empty list, as older cars do. A module without such
   * a list in either report has none.
   */
  const sent = (key: CodeList, who: string[]): "whole" | "silent" | "no" => {
    const now = saidBy(later, key), read = section(later, SECTION_OF[key], "").known, of = (from: typeof now, address: string) => from.find(one => sameSources(one.address, address));
    const answer = (one: (typeof now)[number], was?: (typeof now)[number]) => (one.whole ? "whole" : one.silent && !(was?.whole && was.codes.length === 0) ? "silent" : "no");
    const answers = who.length === 0 ? now.map(one => (read ? answer(one) : "no")) : who.map(address => {
      const [one, was] = [of(now, address), of(before(key), address)];
      return one ? answer(one, was) : read && !was ? "whole" : "no";
    });
    return answers.includes("no") ? "no" : answers.includes("silent") ? "silent" : "whole";
  };
  const tests = monitors(later, "later"), monitorState = tests.known ? tests.value : {}, frame = freezeFrameCode(later, "later"), { enough, km } = drivenSince(later, earlier);
  const { both, down, reset } = earlier ? clearing(earlier, later) : { both: [], down: [], reset: [] };
  return codes.map((name): CodeSince => {
    const code = name.trim().toUpperCase();
    if (stored.includes(code) || pending.includes(code)) return { code, now: stored.includes(code) ? "stored" : "pending", state: "again" };
    const isPermanent = permanent.includes(code), wasPermanent = had("permanent_dtcs", code), who = [...had("stored_dtcs", code), ...had("pending_dtcs", code), ...wasPermanent];
    const once = sent("pending_dtcs", who), whole = sent("stored_dtcs", who) === "whole" && once !== "no" && (wasPermanent.length === 0 || sent("permanent_dtcs", wasPermanent) === "whole");
    if (!whole && !isPermanent) return { code, now: "unknown", state: "unknown" };
    const row = TESTS_OF_CODES.find(({ codes }) => codes.test(code)), watched = WATCHED.find(({ codes }) => codes.test(code)), kind = row ?? watched;
    const monitor = row?.monitors.find(name => ["complete", "incomplete"].includes(monitorState[name])) ?? watched?.monitors.find(name => monitorState[name] === "incomplete");
    const same = kind ? [...new Set([...stored, ...pending, ...permanent])].filter(other => other !== code && kind.codes.test(other)) : [];
    const found = { ...(monitor ? { self_test: { monitor, state: monitorState[monitor] } } : {}), ...(same.length > 0 ? { same_kind: same } : {}) };
    if (isPermanent) return { code, now: "permanent", state: "open", ...found };
    // A test that is complete can be from before the code: when the counters do not show a clearing, or when there are none and the car had found the
    // code only once. To take back its permanent code, though, the car has to have passed the test since.
    const old = earlier !== undefined && wasPermanent.length === 0 && (both.length > 0 ? down.length === 0 : reset.length === 0 && had("stored_dtcs", code).length === 0);
    const unfinished = monitor !== undefined && monitorState[monitor] === "incomplete", tested = row !== undefined && monitor !== undefined && !(code === SMALL_LEAK || old || once === "silent");
    const why = SOOT.test(code) && !(km !== null && km >= SOOT_IS_BACK_KM) ? "soot" : same.length > 0 ? "same_kind"
      : unfinished && row ? "test" : !tested && !enough ? "driving" : unfinished ? "test" // for what is watched all the time, the distance comes first: it says how much is missing
      : (row && !tests.known) || (frame.known && frame.value === code) ? "unclear" : undefined; // a freeze frame goes together with its code
    return why ? { code, now: "gone", state: "open", why, ...found } : { code, now: "gone", state: wasPermanent.length > 0 ? "confirmed" : "quiet", ...found };
  });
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
function aboutCodes(codes: CodeSince[], { km, warmups, since }: Driven, cleared: boolean | null): string[] {
  const sentence = (some: CodeSince[], text: string, name = (c: CodeSince) => c.code) => (some.length > 0 ? [`${list(some.map(name))}: ${text}`] : []);
  const withTest = (c: CodeSince) => `${c.code} (${c.self_test!.monitor})`, withOther = (c: CodeSince) => `${c.code} (${list(c.same_kind!)})`;
  const open = (why: CodeSince["why"]) => codes.filter(c => c.why === why), quiet = codes.filter(c => c.state === "quiet");
  const how = [km !== null && `${km} km`, warmups !== null && `${warmups} warm-up${warmups === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
  const from = since === "clear" ? "since the codes were cleared" : "since the earlier report";
  const early = cleared === false ? "The car's counters do not show that its codes were cleared since the earlier report." : "After a repair that is normal: the workshop clears the codes, and the car still has to test itself.";
  return [
    ...sentence(cleared ? codes.filter(c => c.state === "again") : [], "there again although the codes were cleared in between, so the car has found this fault once more."),
    ...sentence(open("test"), `gone, but the self-test in brackets has not finished, so the car has not looked at that part again, and these reports cannot show whether the fault is gone, too. ${early}`, withTest),
    ...sentence(open("driving"), `gone, but these reports cannot show yet whether the fault is, too. What counts is driving without the code coming back${how ? ` (so far ${how} ${from})` : ""}. ${early}`),
    ...sentence(open("same_kind"), "gone, but the code in brackets is there, and it is of the same kind. So the fault can still be there under another number.", withOther),
    ...sentence(open("soot"), "gone, but it is about the soot in the particulate filter, which is low after the work in any case and comes back over hundreds of kilometers. Ask how much was in it before and after the work, and why it had filled up."),
    ...sentence(open("unclear"), "gone, but the later report cannot show whether the fault is, too: its self-tests were not read, or the freeze frame of this code is still there. Read the car again."),
    ...sentence(quiet.filter(c => c.self_test), "gone, and the self-test in brackets is complete: the car has looked at that part and has found no fault. A good sign, not a proof.", withTest),
    ...sentence(quiet.filter(c => !c.self_test), `gone, and not back after ${how} ${from}. A good sign, not a proof.`),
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
  const oneSimulated = e.simulated !== null && l.simulated !== null && e.simulated !== l.simulated;
  if (oneSimulated) {
    observations.push("One report comes from the simulated vehicle and the other does not, so their differences say nothing about the car.");
  } else if (different.length > 0) {
    observations.push(`The reports do not seem to come from the same car (different: ${list(different)}). If they come from two cars, the differences below say nothing about either of them.`);
  }
  if (hoursBetween !== null && hoursBetween < 0) {
    observations.push("The \"earlier\" report was collected after the \"later\" one; the changes below are described in the order given.");
  }
  const { down: counterDrop, cleared } = clearing(earlier, later);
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
  // What has become of a code, and how far the car was driven since, means something only for two readings of one car, in the order in which they were made.
  const since = !oneSimulated && different.length === 0 && !(hoursBetween !== null && hoursBetween < 0)
    ? { codes: codesSince(codesOf(earlier), later, earlier), driven: drivenSince(later, earlier), codes_cleared_between: cleared } : undefined;
  if (permanent.status === "compared" && permanent.gone.length > 0) {
    const confirmed = permanent.gone.filter(code => since?.codes.some(c => c.code === code && c.state === "confirmed")), doubtful = permanent.gone.filter(code => !confirmed.includes(code));
    if (confirmed.length > 0) observations.push(`Permanent code(s) no longer reported: ${list(confirmed)}. The car's own monitor found that fault no longer present, which is how a repair is confirmed.`);
    if (doubtful.length > 0) observations.push(`Permanent code(s) no longer reported: ${list(doubtful)}. Normally only the car itself takes them back, after its own monitor has passed, but these reports do not show that it has looked again. Ask whether the engine control was replaced or reprogrammed.`);
  }
  if (permanent.status === "compared" && permanent.new.length > 0) {
    observations.push(`New permanent code(s): ${list(permanent.new)}. The car turned the warning light on for this fault; clearing codes or disconnecting the battery does not remove it until the car confirms the repair.`);
  }
  if (since) observations.push(...aboutCodes(since.codes, since.driven, since.codes_cleared_between));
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
    ...since,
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
