import { NoDataError, SAME_CAR, type Elm327 } from "./elm327.js";
import type { ModuleAnswer } from "./modules.js";
import { decodeSensor, type PidDef } from "./pids.js";
import { advertises, supportRequest } from "./supported-pids.js";

/** The car has answered, but a number would claim more than is certain. The reason is the message. */
export class NotShownError extends Error {}
const scaleUnknown = (pid: string, reason: string) =>
  new NotShownError(`Read, but not shown: this car may have its own scale for this value (PID ${pid}), which could not be read (${reason}). Read it again.`);

export interface Reading {
  value: number;
  unit: string;
  /** The control module that gave the value, when the car has several. */
  module?: string;
  /** The PID, when it is not the usual one. */
  pid?: string;
}

/** Reads single sensors through the adapter in use, which can be another one later in a session. */
export function sensorReader(adapter: () => Elm327) {
  let known = { elm: adapter(), cars: adapter().cars, used: 0, answers: new Map<string, ModuleAnswer[] | Error>() };
  const forget = () => { known = { elm: adapter(), cars: adapter().cars, used: 0, answers: new Map() }; };
  const sameCar = () => {
    // They are also used while nothing answers, so having used them just now does not mean that it is still the same car.
    if (known.elm !== adapter() || known.cars !== adapter().cars || performance.now() - known.used > SAME_CAR) forget();
    return known;
  };

  /**
   * Four bytes that a car always gives the same way: which PIDs it has, or the maximum values of its own scales. They are
   * asked for once, and again after a pause, because an adapter with USB power can go from car to car without losing its
   * connection. Empty when no module answers; an answer that cannot be used throws. These two are kept only with `always`.
   */
  const constant = async (cmd: string, always: boolean): Promise<ModuleAnswer[]> => {
    const { elm, answers } = sameCar();
    let answer = answers.get(cmd);
    if (!answer) {
      try {
        answer = await elm.answers(cmd, `4${cmd.slice(1)}`);
        for (const { bytes, error } of answer) {
          if (error) throw new Error(error);
          requireBytes(bytes, 4, cmd);
        }
      } catch (err) {
        answer = err instanceof NoDataError ? [] : err instanceof Error ? err : new Error(String(err));
      }
      if (always || (Array.isArray(answer) && answer.length > 0)) answers.set(cmd, answer);
    }
    known.used = performance.now();
    if (answer instanceof Error) throw answer;
    return answer;
  };

  /** The control modules that say they have a PID. Null stands for the one module that answers on most cars. */
  const modulesWith = async (pid: string): Promise<Array<string | null>> => {
    const number = parseInt(pid, 16);
    // The list with this PID is itself a PID (0120, 0140 ...) in the list before. If that is known, a list that the car
    // does not have is not asked for.
    const list = (number - 1) & 0xe0;
    const before = sameCar().answers.get(supportRequest(list));
    if (Array.isArray(before) && !before.some(({ bytes }) => advertises(bytes, list))) return [];
    return (await constant(supportRequest(number), true)).filter(({ bytes }) => advertises(bytes, number)).map(({ module }) => module);
  };

  /** The answer for one sensor, live (mode 01) or from the freeze frame (02), with one of these numbers of bytes. */
  const ask = async (mode: "01" | "02", pid: string, sizes: number[]) => {
    const cmd = mode === "01" ? `01${pid}` : `02${pid}00`;
    const elm = adapter();
    // The engine module's. A live value can also be that of another module, which is then named, if only that one answers.
    const answer = elm.engineAnswer(cmd, await elm.answers(cmd, `4${cmd.slice(1)}`), mode === "01");
    requireBytes(answer.bytes, sizes.find(size => size === answer.bytes.length) ?? sizes[0], cmd);
    return answer;
  };

  const reading = (def: PidDef, value: number, module: string | null): Reading => ({ value: Math.round(value * 100) / 100, unit: def.unit, ...(module ? { module } : {}) });

  /** The same value with the PID that newer cars use for it, if the car lists that one. Undefined when that does not give it. */
  const readNewer = async (def: PidDef, mode: "01" | "02"): Promise<Reading | undefined> => {
    if (!def.newer) return undefined;
    const { pid, sizes, parse } = def.newer;
    const answer = await modulesWith(pid).then(having => (having.length > 0 ? ask(mode, pid, sizes) : undefined)).catch(() => undefined);
    const value = answer && parse(answer.bytes);
    if (typeof value === "string") throw new NotShownError(`Not shown as one value: ${value} (PID ${pid}).`);
    return value === undefined ? undefined : { ...reading(def, value, answer!.module), pid };
  };

  /**
   * The highest value that a car has set for a sensor (see PidDef.max), or 0 for the usual scale, always that of the module
   * whose answer it is for. Undefined when the car has several modules, but this answer has no name.
   */
  const maximum = async ({ pid, byte, times }: NonNullable<PidDef["max"]>, module: string | null): Promise<number | undefined> => {
    // What was asked for before several modules answered has no names and cannot be matched with this answer any more.
    if (module !== null && [...known.answers.values()].some(kept => Array.isArray(kept) && kept.some(a => a.module === null))) forget();
    const named = (modules: Array<string | null>) => module === null && modules.some(name => name !== null);
    // When the car's list of PIDs cannot be read, the request for the scale itself shows whether there is one.
    const having = await modulesWith(pid).catch(() => undefined);
    if (having && !having.some(name => module === null || name === module)) return 0;
    if (named(having ?? [])) return undefined;
    const scales = await constant(`01${pid}`, !having);
    if (named(scales.map(s => s.module))) return undefined;
    const own = scales.find(s => s.module === module);
    if (!own && having) throw new Error("no answer");
    const max = own ? own.bytes[byte] * times : 0;
    // Without names, this scale can be that of another module than the value. Every module answers 0100.
    if (max > 0 && module === null && named((await constant("0100", true)).map(a => a.module))) return undefined;
    return max;
  };

  /** One sensor in its unit, live (mode 01) or from the freeze frame (02). */
  const read = async (def: PidDef, mode: "01" | "02" = "01", again = true): Promise<Reading> => {
    let answer: ModuleAnswer;
    try {
      answer = await ask(mode, def.pid, def.otherBank ? [def.bytes, def.bytes + 1] : [def.bytes]);
    } catch (err) {
      const newer = err instanceof NoDataError ? await readNewer(def, mode) : undefined;
      if (newer) return newer;
      throw err;
    }
    const { bytes, module } = answer;
    if (!def.max) return reading(def, def.parse(bytes), module);
    try {
      const max = await maximum(def.max, module);
      if (max !== undefined) return reading(def, decodeSensor(def, bytes, max), module);
      if (!again) throw new Error("it does not say which control module it is from");
    } catch (err) {
      forget(); // "Read it again" has to be a new request
      throw scaleUnknown(def.max.pid, err instanceof Error ? err.message : String(err));
    }
    return read(def, mode, false); // now the answer has a name
  };

  return { read, modulesWith, forget };
}

export function requireBytes(bytes: number[], count: number, command: string): void {
  if (bytes.length < count) throw new Error(`Incomplete response to "${command}": expected ${count} bytes, got ${bytes.length}`);
  if (command !== "0902" && bytes.length !== count) throw new Error(`Ambiguous response to "${command}": expected ${count} bytes, got ${bytes.length}`);
}
