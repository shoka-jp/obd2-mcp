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
  const blocks: Block[] = [];
  let module: string | null = null;
  let advertised = true;
  let complete = true;
  for (const base of BASES) {
    if (!advertised) {
      for (let pid = base + 1; pid <= base + 32; pid++) support.set(pid, "not_advertised");
      continue;
    }
    const request = `01${hex(base)}`;
    try {
      const answer = elm.engineAnswer(request, await elm.answers(request, `41${hex(base)}`));
      const { bytes } = answer;
      module = answer.module;
      if (bytes.length !== 4) throw new Error(`Invalid support bitmap for ${request}: expected 4 bytes, received ${bytes.length}`);
      const supported: string[] = [];
      // The last one (base + 32) is the next support query.
      for (let pid = base + 1; pid <= base + 32; pid++) {
        const present = advertises(bytes, pid);
        support.set(pid, present ? "supported" : "not_advertised");
        if (present) supported.push(hex(pid));
      }
      blocks.push({ request, supported_pids: supported });
      advertised = support.get(base + 32) === "supported";
    } catch (error) {
      blocks.push({
        request,
        supported_pids: null,
        error: error instanceof NoDataError && !(error instanceof NotSupportedError)
          ? "No data: support is unknown; the ignition may be off or the vehicle may not have responded."
          : String(error instanceof Error ? error.message : error),
      });
      complete = false;
      break; // Do not guess support for this or any later range.
    }
  }
  const state = (pid: string) => support.get(parseInt(pid, 16)) ?? "unknown";
  // An advertised PID 16, 18, 26 or 28 does not say which oxygen sensor it is, so those names are listed apart.
  const names = (wanted: string) => PIDS.filter(p => state(p.pid) === wanted && !(p.layout && wanted === "supported")).map(p => p.name);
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
