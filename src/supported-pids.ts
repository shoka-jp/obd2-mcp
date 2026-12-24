import type { Elm327 } from "./elm327.js";
import { NoDataError, NotSupportedError } from "./elm327.js";
import { PIDS } from "./pids.js";

type Support = "supported" | "not_advertised" | "unknown";
type Block = {
  request: string;
  supported_pids: string[] | null;
  error?: string;
};

const hex = (value: number) => value.toString(16).toUpperCase().padStart(2, "0");

/** The request (0100, 0120 ...) whose answer says whether a car has this PID: 32 PIDs per answer, one bit each. */
export const supportRequest = (pid: number) => `01${hex((pid - 1) & 0xe0)}`;
export const advertises = (bitmap: number[], pid: number) => (bitmap[((pid - 1) & 0x1f) >> 3] & (0x80 >> ((pid - 1) & 0x07))) !== 0;

/** The support ranges (0100, 0120, …) up to the highest PID this server reads. */
const BASES = Array.from({ length: Math.floor(Math.max(...PIDS.map(p => parseInt(p.pid, 16) - 1)) / 32) + 1 }, (_, i) => i * 32);
export const PID_RANGE = `01-${hex(BASES.at(-1)! + 32)}`;

/** Read only the Mode 01 support ranges used by our live sensor definitions. */
export async function discoverSupportedPids(elm: Pick<Elm327, "answers" | "engineAnswer">) {
  const support = new Map<number, Support>();
  /** PIDs that another control module offers, for example that of a hybrid battery, by the first one that does. */
  const others = new Map<number, string>();
  const blocks: Block[] = [];
  let module: string | null = null;
  let complete = true;
  for (const base of BASES) {
    const range = Array.from({ length: 32 }, (_, i) => base + i + 1); // the last one is the next support query
    const advertised = base === 0 || support.get(base) === "supported";
    for (const pid of range) support.set(pid, "not_advertised");
    if (!advertised && !others.has(base)) continue;
    const request = `01${hex(base)}`;
    try {
      let answers = await elm.answers(request, `41${hex(base)}`);
      // 0100 also shows which modules the car has. A single answer can be that of the gearbox, when the engine has missed the
      // first request: its list would count as that of the car, and nothing would show it. So it is asked for once more.
      if (base === 0 && answers.length === 1 && answers[0].module === null) answers = await elm.answers(request, `41${hex(base)}`).catch(() => answers);
      const lists = answers.filter(a => !a.error && a.bytes.length === 4);
      const supported: string[] = [];
      if (advertised) {
        const answer = elm.engineAnswer(request, answers);
        const { bytes } = answer;
        module = answer.module;
        if (bytes.length !== 4) throw new Error(`Invalid support bitmap for ${request}: expected 4 bytes, received ${bytes.length}`);
        for (const pid of range.filter(pid => advertises(bytes, pid))) {
          support.set(pid, "supported");
          supported.push(hex(pid));
        }
      } else if (lists.length === 0) throw new Error(`Invalid support bitmap for ${request}`);
      for (const { module: other, bytes } of lists) {
        if (other === null || other === module) continue;
        for (const pid of range) if (advertises(bytes, pid) && !others.has(pid)) others.set(pid, other);
      }
      blocks.push({ request, supported_pids: supported });
    } catch (error) {
      blocks.push({
        request,
        supported_pids: null,
        error: error instanceof NoDataError && !(error instanceof NotSupportedError)
          ? "No data: support is unknown; the ignition may be off or the vehicle may not have responded."
          : String(error instanceof Error ? error.message : error),
      });
      if (advertised) complete = false; // the list of another module is an extra
      // Do not guess support for this or any later range.
      for (const pid of support.keys()) if (pid > base) support.delete(pid);
      break;
    }
  }
  const stateOf = (pid: string) => support.get(parseInt(pid, 16)) ?? "unknown";
  const states = new Map(PIDS.map(p => [p.pid, stateOf(p.pid)]));
  // A value counts as supported also with the PID that newer cars use for it, and as unknown if that is not known.
  for (const { pid, newer } of PIDS) if (newer && states.get(pid) === "not_advertised") states.set(pid, stateOf(newer.pid));
  const state = (pid: string) => states.get(pid)!;
  const elsewhere = PIDS.filter(p => state(p.pid) === "not_advertised" && !p.layout && others.has(parseInt(p.pid, 16)));
  // An advertised PID 16, 18, 26 or 28 does not say which oxygen sensor it is, so those names are listed apart.
  const names = (wanted: string) => PIDS.filter(p => state(p.pid) === wanted && !(p.layout && wanted === "supported") && !elsewhere.includes(p)).map(p => p.name);
  const layoutDependent = PIDS.filter(p => p.layout && state(p.pid) === "supported").map(p => p.name);
  return {
    mode: "01",
    pid_range: PID_RANGE,
    ...(module ? { module } : {}),
    collected_at: new Date().toISOString(),
    complete,
    supported_sensor_names: names("supported"),
    not_advertised_sensor_names: names("not_advertised"),
    unknown_sensor_names: names("unknown"),
    ...(elsewhere.length
      ? {
          other_module_sensor_names: Object.fromEntries(elsewhere.map(p => [p.name, others.get(parseInt(p.pid, 16))!])),
          other_module_note: "The engine module does not offer these, but the control module named here does. read_live_data reads them, too, and names the module with the value.",
        }
      : {}),
    ...(layoutDependent.length
      ? {
          oxygen_layout_dependent_sensor_names: layoutDependent,
          oxygen_layout_note: "These PIDs are advertised, but which oxygen sensor each one is depends on the vehicle's numbering (oxygen_sensors.pid in read_readiness). read_live_data checks that before reading and refuses the name that does not match.",
        }
      : {}),
    blocks,
    note: "Support flags describe what the responding vehicle advertises, not a successful sensor reading. Only the range used by this server is covered, and later ranges only when the car advertises them. Unknown support must not be treated as unsupported. An empty pids array in a live read or diagnostic report still selects the defaults.",
  };
}
