import { needsTime, reassembleByHeader } from "./mode09.js";

/**
 * On many cars several control modules answer the same request, for example the engine and an automatic
 * transmission. With message headers on (ATH1) every line names its sender; this takes such an answer apart.
 */
export interface ModuleAnswer {
  /**
   * The sender's address as read_ecu_info gives it (7E8, 18DAF110), on the older protocols its header byte (10).
   * Null when only one module answers for the car, so that nobody had to ask which.
   */
  module: string | null;
  /** The bytes after the expected prefix; empty when there is an error. */
  bytes: number[];
  /** Why this module's answer cannot be used. */
  error?: string;
  /** It asked for more time, and its answer did not come (see splitPending). */
  pending?: true;
}

/** What an address usually stands for: 7E8 and 7E9 by ISO 15765-4, the others by SAE J2178. The module itself does not say it. */
export function usualRole(module: string): "engine" | "transmission" | undefined {
  if (/^(?:7E8|(?:18DAF1)?1[0-7])$/.test(module)) return "engine";
  if (/^(?:7E9|(?:18DAF1)?1[89A-F])$/.test(module)) return "transmission";
  return undefined;
}

/** The engine among these modules; undefined when no address, or more than one, usually stands for it. */
export function engineOf(modules: string[]): string | undefined {
  const engines = modules.filter(module => usualRole(module) === "engine");
  return engines.length === 1 ? engines[0] : undefined;
}

/**
 * Whether a status (the four bytes of 0101) lists monitors that only an engine has: misfire, fuel system and those in the
 * third byte. A gearbox has at most "components".
 */
export const listsEngineMonitors = (status: number[]) => (status[1] & 0x03) !== 0 || status[2] !== 0;

const plain = (line: string) => line.replace(/\s/g, "").toUpperCase();

/** 7F, the mode, then 11, 12 or 31: the vehicle does not support the request. */
export const isRefusal = (line: string, cmd: string) => new RegExp(`^7F${cmd.slice(0, 2)}(?:11|12|31)$`).test(line);

const isCodeList = (prefix: string) => /^4[37A]$/.test(prefix);

/** A line of trouble codes on the older protocols, without headers: always seven data bytes, which no short answer on CAN has. */
export const isOlderCodeLine = (line: string, prefix: string) => isCodeList(prefix) && plain(line).startsWith(prefix) && /^[0-9A-F]{14}$/.test(plain(line));

/**
 * The answers in lines without headers, by their size in bytes: short ones, and the length lines of long CAN answers.
 * More than one means that several modules answered, except that on the older protocols a long list of trouble codes
 * is several lines of one module as well. Empty when a second read would not help: other text, or code lines of a
 * different size, show a damaged answer, and Mode 09 on the older protocols has several numbered lines per module.
 */
export function answerSizes(raw: string[], cmd: string, prefix: string): number[] {
  const lines = raw.map(plain).filter(l => !isRefusal(l, cmd));
  const older = lines.filter(l => isOlderCodeLine(l, prefix)).length;
  const isLength = (line: string) => /^0[0-9A-F]{2}$/.test(line); // 490 is the rest of a line, not a length
  if (!lines.every(l => /^(?:[0-9A-F]:)?[0-9A-F]+$/.test(l)) || (older > 0 && older < lines.length) || (cmd.startsWith("09") && !lines.some(isLength))) return [];
  return lines.flatMap(l => (isLength(l) ? [parseInt(l, 16)] : l.startsWith(prefix) ? [l.length / 2] : []));
}

export const CAN_SENDER = /^(?:7E[89A-F]|18DAF1[0-9A-F]{2})/;

/**
 * "Request received, answer follows" (7F, the mode, 78): a module that needs longer says so first. With headers that
 * stands on CAN behind the address and the length, on the older protocols between three header bytes and a checksum
 * byte. A line of codes can look like the latter, but it begins with the answer code, or on CAN with the frame number.
 * On J1850 PWM every header begins with 41, which is no sign of an answer to mode 01.
 */
export function isPending(raw: string, cmd: string): boolean {
  const [line, text, address] = [plain(raw), `7F${cmd.slice(0, 2)}78`, CAN_SENDER.exec(plain(raw))?.[0]];
  return line === text || (address ? line.startsWith(`03${text}`, address.length) : /^[0-9A-F]{14}$/.test(line) && line.startsWith(text, 6) && !(isCodeList(`4${cmd[1]}`) && line.startsWith(`4${cmd[1]}`)));
}

/**
 * Leaves out every 78 that stands in front of an answer of the same module; without headers all lines count as those of
 * one module. `waits` names the sender of each 78, `pending` the modules whose last word it is ("" without headers): what
 * stands in front of it is a late answer to an earlier request.
 */
export function splitPending(raw: string[], cmd: string): { lines: string[]; waits: string[]; pending: string[] } {
  const waits = raw.filter(line => isPending(line, cmd));
  const unnamed = waits.some(line => plain(line).startsWith("7F"));
  const sender = (line: string) => (unnamed ? "" : CAN_SENDER.exec(plain(line))?.[0] ?? plain(line).slice(4, 6));
  const said = new Map<string, number[]>();
  if (waits.length > 0) for (const [i, line] of raw.entries()) said.set(sender(line), [...(said.get(sender(line)) ?? []), i]);
  const done = new Set<number>();
  const pending: string[] = [];
  for (const [module, own] of said) {
    const answer = own.findIndex(i => !isPending(raw[i], cmd));
    for (const i of own.slice(0, answer)) done.add(i); // without an answer (-1), the last one stays
    if (isPending(raw[own.at(-1)!], cmd)) pending.push(module);
  }
  return { lines: raw.filter((_, i) => !done.has(i)), waits: waits.map(sender), pending };
}

/** Who refuses the request as not supported, in lines of the older protocols with headers. splitByModule leaves them out. */
export const refusing = (raw: string[], cmd: string) => raw.map(plain).filter(line => isRefusal(line.slice(6, 12), cmd)).map(line => line.slice(4, 6));

/**
 * What each module says, in lines with headers, sorted by address. A module that refuses the request as not supported
 * is left out, as if it were silent; not so for clearing codes (04). Null when no line has a header: the adapter
 * ignores ATH1, or it restarted and forgot it. `padded` remembers the modules that fill up their CAN frames.
 */
export function splitByModule(raw: string[], cmd: string, prefix: string, padded: Set<string>): ModuleAnswer[] | null {
  const { lines: rest, pending } = splitPending(raw, cmd);
  const lines = rest.map(plain);
  const can = lines.some(line => CAN_SENDER.test(line));
  // Older protocols: three header bytes, the third names the sender. A line of codes can look like that without them. With a
  // foreign character in it, a line names nobody: parseInt would read on in front of that, and a light that is on became "off".
  const olderSender = (line: string) => (/^[0-9A-F]+$/.test(line) && !isOlderCodeLine(line, prefix) && (line.startsWith(prefix, 6) || line.startsWith(`7F${cmd.slice(0, 2)}`, 6)) ? line.slice(4, 6) : undefined);
  const senders = new Map<string, string[]>();
  let unnamed: string | undefined;
  for (const line of lines) {
    const module = can ? CAN_SENDER.exec(line)?.[0] : olderSender(line);
    if (module) senders.set(module, [...(senders.get(module) ?? []), line]);
    else unnamed ??= line;
  }
  if (senders.size === 0) return null;
  if (unnamed !== undefined) throw new Error(`Ambiguous response to "${cmd}": a line does not name its control module (${unnamed})`);
  const answers: ModuleAnswer[] = [];
  for (const [module, lines] of [...senders].sort(([a], [b]) => a.localeCompare(b))) {
    if (pending.includes(module)) {
      answers.push({ module, bytes: [], error: needsTime(module, cmd), pending: true });
      continue;
    }
    try {
      const hex = can ? canMessage(module, lines, padded) : olderMessage(module, lines, prefix);
      if (isRefusal(hex, cmd) && cmd !== "04") continue;
      if (hex.length % 2 || !hex.startsWith(prefix)) throw new Error(`Unexpected answer from ${module}: ${hex}`);
      answers.push({ module, bytes: (hex.slice(prefix.length).match(/../g) ?? []).map(byte => parseInt(byte, 16)) });
    } catch (err) {
      answers.push({ module, bytes: [], error: err instanceof Error ? err.message : String(err) });
    }
  }
  return answers;
}

function canMessage(module: string, lines: string[], padded: Set<string>): string {
  const full = (line: string) => line.length === module.length + 16;
  // A module that fills up its frames to eight bytes always does. A shorter one has lost data, and its filler would take the place.
  if (padded.has(module) && !lines.every(full)) throw new Error(`Incomplete frame from ${module}`);
  const bytes = reassembleByHeader(lines, module.length).get(module)!;
  if (bytes instanceof Error) throw bytes;
  if (full(lines.at(-1)!) && bytes.length < (lines.length === 1 ? 7 : 7 * lines.length - 1)) padded.add(module);
  return bytes.map(byte => byte.toString(16).toUpperCase().padStart(2, "0")).join("");
}

/** Both K-line protocols end a line with the sum of its bytes. */
function hasRightSum(line: string): boolean {
  const bytes = (line.match(/../g) ?? []).map(byte => parseInt(byte, 16));
  return bytes.pop() === bytes.reduce((sum, byte) => (sum + byte) & 0xff, 0);
}

/** One module's answer on the older protocols: at most seven data bytes per line, behind the header and before a checksum byte. */
function olderMessage(module: string, lines: string[], prefix: string): string {
  const data = lines.map(line => line.slice(6, -2));
  const own = data.every(d => d.startsWith(prefix));
  if (isCodeList(prefix) && own) {
    // Three codes in every line. The last one is filled up with zeros; if it is not, its checksum has to show that it is whole.
    const whole = data.every((d, i) => d.length === 14 || (i === data.length - 1 && d.length < 14 && d.length % 4 === 2 && hasRightSum(lines[i])));
    if (!whole) throw new Error(`Incomplete answer from ${module}`);
    return prefix + data.map(d => d.slice(2)).join("");
  }
  if (data.length === 1) return data[0];
  // Mode 09 numbers its lines from 01.
  if (prefix.startsWith("49") && own && data.every((d, i) => d.length === 14 && parseInt(d.slice(4, 6), 16) === i + 1)) {
    return prefix + data.map(d => d.slice(6)).join("");
  }
  throw new Error(`More than one answer from ${module}`);
}

/** What one module said, decoded; `error` when its answer cannot be used. */
export type ModuleValue<T> = { module: string | null; value?: T; error?: string };

/**
 * Decode each answer by itself, so that one that cannot be used does not hide the others. When one module answers for
 * the car, its error is thrown.
 */
export function decodeAnswers<T>(answers: ModuleAnswer[], decode: (bytes: number[], module: string | null) => T): ModuleValue<T>[] {
  return answers.map(({ module, bytes, error }) => {
    try {
      if (error) throw new Error(error);
      return { module, value: decode(bytes, module) };
    } catch (err) {
      if (module === null) throw err;
      return { module, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

/** How a result names a module: nothing when one module answers for the car. */
export const moduleName = (module: string | null) => (module === null ? {} : { address: module, ...(usualRole(module) ? { usual_role: usualRole(module) } : {}) });

/** The warning light: on if one module says so, off only if every module says so, otherwise unknown. */
export const anyOn = (lights: Array<boolean | null>) => lights.includes(true) || (lights.includes(null) ? null : false);

/** The codes of all modules, each once. Empty only if every module says that it has none; the list of a single module stays as it is. */
export function allCodes(lists: Array<string[] | null>): string[] | null {
  if (lists.length === 1) return lists[0];
  const codes = [...new Set(lists.flatMap(list => list ?? []))];
  return codes.length === 0 && lists.includes(null) ? null : codes;
}
