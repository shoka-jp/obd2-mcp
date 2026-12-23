import { NoDataError, type Elm327 } from "./elm327.js";
import type { ModuleAnswer } from "./modules.js";
import { decodeSensor, type PidDef } from "./pids.js";
import { advertises, supportRequest } from "./supported-pids.js";

/** No adapter gets into another car and has that car's answer sooner than this, in milliseconds. */
const SAME_CAR = 10000;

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
  let known = { elm: adapter(), used: 0, answers: new Map<string, ModuleAnswer[] | Error>() };
  const forget = () => { known = { elm: adapter(), used: 0, answers: new Map() }; };
  const sameCar = () => {
    if (known.elm !== adapter() || performance.now() - known.used > SAME_CAR) forget();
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

  /** One sensor in its unit, live (mode 01) or from the freeze frame (02). */
  const read = async (def: PidDef, mode: "01" | "02" = "01"): Promise<Reading> => {
    let bytes: number[], module: string | null;
    try {
      ({ bytes, module } = await ask(mode, def.pid, [def.bytes]));
    } catch (err) {
      const newer = err instanceof NoDataError ? await readNewer(def, mode) : undefined;
      if (newer) return newer;
      throw err;
    }
    let max = 0;
    if (def.max) {
      const { pid, byte, times } = def.max;
      // When the car's list of PIDs cannot be read, the request for the scale itself shows whether there is one.
      const having = await modulesWith(pid).catch(() => undefined);
      if (!having || having.some(name => module === null || name === module)) {
        const scales = await constant(`01${pid}`, !having).catch(err => { throw scaleUnknown(pid, err.message); });
        // Several modules have answered only now. The same request again shows which of them this value comes from.
        if (module === null && [...(having ?? []), ...scales.map(s => s.module)].some(name => name !== null)) ({ bytes, module } = await ask(mode, def.pid, [def.bytes]));
        const own = scales.find(s => s.module === module);
        if (!own && having?.includes(module)) throw scaleUnknown(pid, "no answer");
        max = own ? own.bytes[byte] * times : 0;
      }
    }
    return reading(def, decodeSensor(def, bytes, max), module);
  };

  return { read, modulesWith, forget };
}

export function requireBytes(bytes: number[], count: number, command: string): void {
  if (bytes.length < count) throw new Error(`Incomplete response to "${command}": expected ${count} bytes, got ${bytes.length}`);
  if (command !== "0902" && bytes.length !== count) throw new Error(`Ambiguous response to "${command}": expected ${count} bytes, got ${bytes.length}`);
}
