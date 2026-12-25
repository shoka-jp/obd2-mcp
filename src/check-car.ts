import { adapterNote } from "./adapter-note.js";
import { Elm327 } from "./elm327.js";
import { hidePlaces } from "./hide.js";
import { atTerminal, connectionBroke, COPY_OF_THE_CHIP, nextStep, VERDICTS, WHAT_WAS_READ, type Verdict } from "./hints.js";
import { carReader } from "./readings.js";
import type { ReportLanguage } from "./report-text.js";
import { isName, type Transport } from "./stream.js";
import { VERSION } from "./version.js";
import { CHASSIS_NUMBER, withoutLateNumber } from "./vin.js";

/**
 * A short, read-only test of a real adapter and car: is it the adapter or the car? A page in a browser gets the result as data,
 * and `obd2-mcp --check` prints it as a Markdown summary to paste into the "Real setup report" issue form.
 * It never reads the VIN or chassis number or clears codes, and it leaves out port names,
 * network addresses and other identifying details.
 */

export const REPORT_FORM = "https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml";
export const TROUBLESHOOTING = "https://github.com/shoka-jp/obd2-mcp/blob/main/docs/troubleshooting.md";

/** Used when the adapter did not answer and the error carries no hint of its own (for example a port that does not exist). */
const NO_ADAPTER_NEXT_STEP =
  "Check the connection value with obd2-mcp --list-ports, or run obd2-mcp --check without --connection to look for the adapter.";
const NO_BLE_ADAPTER_NEXT_STEP =
  "Check that Bluetooth is on and the extra package is installed (docs/adapters.md), turn the ignition on, keep the adapter close to the computer and disconnect it from any phone app, or run obd2-mcp --check --ble to look for it.";

/** A page need not say more than the transport. */
export interface CheckTarget {
  transport: Transport;
  mock?: boolean;
  /** "serial", "tcp", "ble" or "mock"; how the connection was chosen is added in brackets. */
  kind?: string;
  how?: string;
}
/** A simulated car names itself, so that nobody takes it for a real one when `mock` is forgotten. */
export const isSimulated = ({ transport, mock = transport.describe().startsWith("mock:") }: CheckTarget): boolean => mock;
export const connectionOf = ({ transport, kind = transport.describe().split(":")[0], how = "chosen in the browser" }: CheckTarget): string => `${kind} (${how})`;
/** What reads the car there. */
export const IN_A_BROWSER = `obd2-mcp ${VERSION} in a browser`;

/** One thing that was tried. */
export interface CheckStep {
  /** The name of the reading, as in a report. */
  name: string;
  /** For the table, in English. */
  label: string;
  result: string;
  /** Something came back. Without it and without an error, this car does not have that, as many do not. */
  read: boolean;
  /** What went wrong, also when only a part did. */
  error?: string;
  ms: number;
}

/** Nothing in it identifies the computer, the network or the car. */
export interface CheckResult {
  /** What the adapter calls itself. */
  adapter?: string;
  /** It knew all that is needed to begin, and the car could be asked. */
  started: boolean;
  /** The commands that it did not know. Most of them do not matter. */
  unknown: string[];
  voltage?: string;
  protocol?: string;
  steps: CheckStep[];
  /** What to try in a terminal, in English. For a page there is verdictText(). */
  hint?: string;
  simulated: boolean;
  /** For example "serial (found automatically)". */
  connection: string;
}

export interface CheckOptions {
  signal?: AbortSignal;
  /** Before each step: its number, how many there are, its name, and its label in English. */
  progress?: (step: number, steps: number, name: string, label: string) => void | Promise<void>;
  now?: () => number;
}

/**
 * Windows, network and POSIX paths and file: URLs. Folder names can contain spaces, so it rather removes too much than leave a part
 * of the user's name. The group is the character in front of a POSIX path (no lookbehind: see hide.ts).
 */
const FILE_PATH = /(?:file:\/\/|\b[a-z]:[\\/]|\\\\|(^|[^\w./])\/(?=[\w.@-]))(?:[^\n"'`<>|*?:]|'(?=\w))*/gi;

/** Cut a long text between two words, unless a very long "word" would be lost, such as a sentence in Japanese. */
const shorten = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S{0,30}$/, "")}…`);

/** A text without anything that could identify the computer, network or vehicle. */
export const anonymous = (text: string): string =>
  hidePlaces(text, place => `<${place}>`)
    .replace(FILE_PATH, "$1<path>")
    .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, "<VIN>")
    .replace(new RegExp(`\\b${CHASSIS_NUMBER.source}\\b`, "g"), "<chassis number>");

/**
 * The same for what the adapter says about itself, which can hold an address. And the answer of the car to an earlier program,
 * with the number of the car, can arrive late, in front of the adapter's name.
 */
export const aboutItself = (answer: string): string => withoutLateNumber(anonymous(answer).replace(/(?:[\dA-F][: ]?){12,}/gi, "<data>"));

/** A text for the table of the summary: one line, and not too long. */
export function scrub(text: string): string {
  const clean = anonymous(text)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ See docs\/\S+$/, ""); // the summary has its own next step
  return shorten(clean, 160);
}

/** What the results do not tell: the name of an adapter that cannot be started, and the commands that it answers with "?", because it does not know them. */
interface Heard { name?: string; unknown: Set<string>; gaveUp?: string }

/** The same adapter; what it says about itself is noted. `gaveUp`: why it cannot be started, so that nobody tries it again. */
function listenTo(inner: Transport, heard: Heard): Transport {
  return {
    describe: () => inner.describe(), close: () => inner.close(),
    open: async () => { if (heard.gaveUp !== undefined) throw new Error(heard.gaveUp); return inner.open(); },
    get hadNul() { return inner.hadNul; },
    async sendRaw(cmd, timeoutMs) {
      const answer = await inner.sendRaw(cmd, timeoutMs);
      if (cmd.startsWith("AT") && /(?:^|[\r\n])\s*\?\s*$/.test(answer)) heard.unknown.add(cmd);
      if (cmd === "ATZ") heard.name = answer.split(/[\r\n]+/).filter(isName).at(-1) ?? heard.name;
      return answer;
    },
  };
}

/** Every error that a result holds, however deep. */
const errorsIn = (value: unknown, inside = false): string[] =>
  typeof value === "string" ? (inside ? [value] : []) : Object.entries(value ?? {}).flatMap(([key, inner]) => errorsIn(inner, inside || /error/.test(key)));
/** Those that say something about this car: it does not have a value, or writes a name in its own way. Nothing got lost on the way. */
const NO_FAULT = /^(?:No data|Not available|Not shown|Read, but not shown|Unreadable|Unexpected length|Invalid answer|Answer to)|but did not answer$/;

/**
 * What the car itself says that it has, but did not send: a sensor on its own list, or its trouble codes. An adapter that loses answers says
 * "no data", too, so without this the check would say that all is well.
 */
function missing({ live_data = {}, dtc_count, stored_dtcs, stored_dtcs_incomplete: part }: Record<string, unknown>, listed: unknown[]): string | undefined {
  if (Array.isArray(part)) return `Incomplete list of stored trouble codes: the car counts ${dtc_count ?? "more"}, but sent ${part.length || "none"}`;
  if (stored_dtcs === null) return "No data: the car did not send its list of stored trouble codes.";
  return Object.entries(live_data as Record<string, { error?: string }>).find(([name, { error = "" }]) => listed.includes(name) && error.startsWith("No data"))?.[1].error;
}

/** Tries one reading after the other and closes the connection. It throws only when `signal` has stopped it. */
export async function checkCar(target: CheckTarget, { signal, progress, now = () => performance.now() }: CheckOptions = {}): Promise<CheckResult> {
  const simulated = isSimulated(target);
  const heard: Heard = { unknown: new Set() };
  const elm = new Elm327(listenTo(target.transport, heard));
  const car = carReader({ elm, mock: simulated });
  const facts: Record<string, string> = {};
  /** The sensors that the car says it has. */
  let listed: unknown[] = [];
  type Read = () => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
  const readers: Array<[name: string, label: string, read: Read, summarise: (data: Record<string, unknown>) => string]> = [
    ["connection_status", "Adapter answers (ATZ, ATI)", car.connectionStatus, d => {
      facts.name = String(d.adapter ?? "unknown");
      if (typeof d.battery_voltage === "string") facts.voltage = scrub(d.battery_voltage);
      return "OK";
    }],
    ["read_supported_pids", "Supported sensors (0100 onwards)", car.readSupportedPids, d => {
      listed = Array.isArray(d.supported_sensor_names) ? d.supported_sensor_names : [];
      const unknown = Array.isArray(d.unknown_sensor_names) ? d.unknown_sensor_names.length : 0;
      return `OK: ${listed.length} supported${unknown ? `, ${unknown} unknown` : ""}`;
    }],
    ["read_live_data", "Live values (01)", () => car.readLiveData({}), d => {
      const values = Object.values((d.live_data ?? {}) as Record<string, { value?: unknown }>);
      const read = values.filter(v => typeof v.value === "number").length;
      return read > 0 ? `OK: ${read} of ${values.length} read` : `none of ${values.length} read`;
    }],
    ["read_dtcs", "Trouble codes (03, 07)", car.readDtcs, d => {
      const part = Array.isArray(d.stored_dtcs_incomplete) ? d.stored_dtcs_incomplete.length : undefined;
      const stored = part !== undefined ? (typeof d.dtc_count === "number" ? `${part} of ${d.dtc_count}` : `${part} or more`) : Array.isArray(d.stored_dtcs) ? d.stored_dtcs.length : "unknown";
      const pending = Array.isArray(d.pending_dtcs) ? d.pending_dtcs.length : "unknown";
      const modules = Array.isArray(d.modules) ? `, from ${d.modules.length} control module${d.modules.length === 1 ? "" : "s"}` : "";
      return `OK: ${stored} stored, ${pending} pending, warning light ${d.mil_on === true ? "on" : d.mil_on === false ? "off" : "unknown"}${modules}`;
    }],
    ["read_permanent_dtcs", "Permanent codes (0A)", car.readPermanentDtcs, d =>
      Array.isArray(d.permanent_dtcs) ? `OK: ${d.permanent_dtcs.length}` : "no answer or not supported"
    ],
    ["read_freeze_frame", "Freeze frame (02)", car.readFreezeFrame, d =>
      d.freeze_frame ? "OK: stored" : typeof d.note === "string" && /^No freeze frame stored/.test(d.note) ? "OK: none stored" : "no answer"
    ],
    ["read_readiness", "Readiness (0101)", car.readReadiness, d => {
      const engine = d.engine_type === "compression_ignition" ? "diesel" : d.engine_type === "spark_ignition" ? "petrol" : "engine type unknown";
      return `OK: ${d.complete_count} of ${d.supported_count} complete (${engine})`;
    }],
    ["read_ecu_info", "Control modules (09 with headers)", car.readEcuInfo, d => {
      if (typeof d.protocol === "string") facts.protocol = d.protocol;
      if (d.supported !== true) return typeof d.note === "string" ? `not supported: ${shorten(scrub(d.note), 90)}` : "not supported";
      const modules = Array.isArray(d.modules) ? d.modules : [];
      return `OK: ${modules.length} module${modules.length === 1 ? "" : "s"}`;
    }],
    ["read_monitor_tests", "Monitor tests (06 with headers)", car.readMonitorTests, d => {
      if (d.supported !== true) return typeof d.note === "string" ? `not supported: ${shorten(scrub(d.note), 90)}` : "not supported";
      const c = (d.counts ?? {}) as Record<string, unknown>;
      return `OK: ${c.pass} pass, ${c.fail} fail, ${c.not_run} not run${Array.isArray(d.misfire_counts) ? `, misfire counts for ${d.misfire_counts.length} cylinders` : ""}`;
    }],
  ];
  const steps: CheckStep[] = [];
  let started = false;
  // The hint of the first failed step only: later failures usually repeat it.
  let failed = false;
  let hint: string | undefined;
  const stop = () => void elm.retire().catch(() => undefined);
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    for (const [i, [name, label, read, summarise]] of readers.entries()) {
      await progress?.(i + 1, readers.length, name, label);
      const begun = now();
      const { content, isError } = await read().catch(err => car.fail(err));
      if (signal?.aborted) throw new Error("The check was stopped before it was complete.");
      const data = JSON.parse(content[0].text) as Record<string, unknown>;
      // Sensor support that was read only in part is marked as an error without naming one: show what was read.
      const failure = isError ? data.error : undefined;
      if (failure !== undefined && !failed) {
        failed = true;
        if (typeof data.hint === "string") hint = atTerminal(data.hint);
      }
      const result = failure !== undefined ? `failed: ${scrub(String(failure))}` : summarise(data);
      const none = /^none of/.test(result); // every car has some of these values
      const error = errorsIn(data).find(text => failure !== undefined || none || !NO_FAULT.test(text)) ?? missing(data, listed);
      steps.push({ name, label, result, read: result.startsWith("OK"), ...(error ? { error: anonymous(error) } : {}), ms: Math.round(now() - begun) });
      started ||= elm.inUse;
      // As in readCar(), the start may fail once. Every reading would try it again, about twenty times in all: half a minute with a made-up adapter.
      if (!started && i > 0) heard.gaveUp ??= error;
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    await elm.close().catch(() => undefined);
  }
  // An adapter that does not know a necessary command (ATSP0) cannot be started, but it has said its name before that.
  const name = facts.name ?? heard.name;
  return { adapter: name && scrub(aboutItself(name)), started, unknown: [...heard.unknown], voltage: facts.voltage, protocol: facts.protocol, steps, hint, simulated, connection: connectionOf(target) };
}

/**
 * The adapter does not know a command that it needs. Or several control modules have answered at once, and it does not show which answer is
 * whose: some copies say OK to ATH1, but show no addresses all the same.
 */
const UNKNOWN_COMMAND = /^Adapter rejected AT\w+: \?/;
const NAMELESS = /^Ambiguous or invalid response to "[^"]*": (4[\dA-F]{1,3})[\dA-F ]* \| \1|does not name the control modules/;

/**
 * Is it the adapter or the car? A silent car comes before an adapter that lacks something, because the usual reason is the ignition.
 * A name that points to a copy of the chip decides nothing.
 */
export function verdict({ started, steps }: CheckResult): Verdict {
  const car = steps.filter(({ name }) => name !== "connection_status");
  const errors = car.flatMap(({ error }) => error ?? []);
  const lacks = errors.some(error => UNKNOWN_COMMAND.test(error) || NAMELESS.test(error));
  if (car.some(({ read }) => read)) return lacks ? "adapter_lacks_commands" : errors.length > 0 ? "partly" : "works";
  // Nothing came from the car. What went wrong first is the reason for all that follows.
  const [first = ""] = errors;
  if (!started) return lacks ? "adapter_lacks_commands" : "no_adapter";
  // An adapter that says nothing more once it looks for the car has met a silent one: it has answered everything before that.
  if (connectionBroke(first) && !first.startsWith("Timeout")) return "no_adapter";
  // What the adapter lacks is the reason only when several control modules have answered at once.
  return NAMELESS.test(first) ? "adapter_lacks_commands" : "car_silent";
}

/**
 * With these errors, the sentence for the verdict would send the owner the wrong way, and hints.ts has the right one: the device is no adapter
 * or not allowed; the car refuses the usual questions, as some of the newest do, or was still working on its answer, so it is not silent and a
 * borrowed adapter would not help; nothing shows which control module is the engine, which is the fault of neither.
 */
const KNOWN: Partial<Record<Verdict, RegExp>> = {
  no_adapter: /No known serial layout|^Adapter rejected AT|^Invalid adapter identity|denied|not allowed/i,
  car_silent: /does not support "010[01]"|asked for more time/,
  partly: /\d+ control modules answered/,
};

/** The verdict for the owner of the car on a page, with what to do next. */
export function verdictText(result: CheckResult, lang: ReportLanguage = "en"): string {
  const found = verdict(result);
  const errors = result.steps.flatMap(({ error }) => error ?? []);
  const known = errors.filter(error => KNOWN[found]?.test(error));
  if (known.length > (found === "partly" ? errors.length - 1 : 0)) return nextStep(known[0], "", { lang, where: "page" }) ?? VERDICTS[found][lang];
  const copy = found === "works" && result.adapter !== undefined && adapterNote(result.adapter) !== undefined;
  const usable = found === "adapter_lacks_commands" && result.steps.some(({ name, read }) => read && name !== "connection_status");
  return `${VERDICTS[found][lang]}${copy ? COPY_OF_THE_CHIP[lang] : ""}${usable ? WHAT_WAS_READ[lang] : ""}`;
}

/**
 * The summary for the issue form. `program`: what has read the car, and where. `advice`: also what the owner can do, in the words of
 * a terminal; a page shows verdictText() instead.
 */
export function renderCheck({ adapter, unknown, voltage, protocol, steps, hint, simulated, connection }: CheckResult, { program = IN_A_BROWSER, advice = false } = {}): string {
  const about = advice && adapter && adapterNote(adapter);
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  // A plain next step under the table. The hints are fixed texts (see hints.ts), so they carry no port name or address of this computer.
  const nextStep = !advice
    ? []
    : !adapter
      ? [`**The adapter did not answer, so the other steps could not run.** What to try: ${hint ?? (connection.startsWith("ble ") ? NO_BLE_ADAPTER_NEXT_STEP : NO_ADAPTER_NEXT_STEP)} More: ${TROUBLESHOOTING}`, ""]
      : hint
        ? [`What to try for the first failed step: ${hint} More: ${TROUBLESHOOTING}`, ""]
        : [];
  return [
    "### obd2-mcp check",
    "",
    `- ${program}`,
    `- Connection: ${connection}`,
    `- Adapter: ${adapter ?? "no answer"}`,
    ...(about ? [`- About this adapter: ${about}`] : []),
    ...(unknown.length ? [`- Commands that it did not know: ${unknown.join(", ")}`] : []),
    `- Voltage at the port: ${voltage ?? "unknown"}`,
    `- Protocol: ${protocol ?? "unknown"}`,
    ...(simulated ? ["- **Simulated vehicle: this is not a real setup.**"] : []),
    "",
    "| Step | Result | Time |",
    "|---|---|---|",
    ...steps.map(s => `| ${s.label} | ${s.result.replace(/\|/g, "/")} | ${seconds(s.ms)} |`),
    "",
    ...nextStep,
    "Read-only: no VIN or chassis number was read and no codes were cleared. Port names and network addresses are left out.",
    `Paste this into the real setup report: ${REPORT_FORM}`,
  ].join("\n");
}
