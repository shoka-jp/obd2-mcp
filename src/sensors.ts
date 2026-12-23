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
}

/** Reads single sensors through the adapter in use, which can be another one later in a session. */
export function sensorReader(adapter: () => Elm327) {
  let known = { elm: adapter(), used: 0, answers: new Map<string, ModuleAnswer[] | Error>() };
  const forget = () => { known = { elm: adapter(), used: 0, answers: new Map() }; };

  /**
   * Four bytes that a car always gives the same way: which PIDs it has, or the maximum values of its own scales. They are
   * asked for once, and again after a pause, because an adapter with USB power can go from car to car without losing its
   * connection. Empty when no module answers; an answer that cannot be used throws. These two are kept only with `always`.
   */
  const constant = async (cmd: string, always: boolean): Promise<ModuleAnswer[]> => {
    if (known.elm !== adapter() || performance.now() - known.used > SAME_CAR) forget();
    const { elm, answers } = known;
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
    return (await constant(supportRequest(number), true)).filter(({ bytes }) => advertises(bytes, number)).map(({ module }) => module);
  };

  /** One sensor in its unit, live (mode 01) or from the freeze frame (02). */
  const read = async (def: PidDef, mode: "01" | "02" = "01"): Promise<Reading> => {
    const cmd = mode === "01" ? `01${def.pid}` : `02${def.pid}00`;
    const ask = async () => {
      const elm = adapter();
      // The engine module's value. A live one can also be that of another module, which is then named, if only that one answers.
      const answer = elm.engineAnswer(cmd, await elm.answers(cmd, `4${cmd.slice(1)}`), mode === "01");
      requireBytes(answer.bytes, def.bytes, cmd);
      return answer;
    };
    let { bytes, module } = await ask();
    let max = 0;
    if (def.max) {
      const { pid, byte, times } = def.max;
      // When the car's list of PIDs cannot be read, the request for the scale itself shows whether there is one.
      const having = await modulesWith(pid).catch(() => undefined);
      if (!having || having.some(name => module === null || name === module)) {
        const scales = await constant(`01${pid}`, !having).catch(err => { throw scaleUnknown(pid, err.message); });
        // Several modules have answered only now. The same request again shows which of them this value comes from.
        if (module === null && [...(having ?? []), ...scales.map(s => s.module)].some(name => name !== null)) ({ bytes, module } = await ask());
        const own = scales.find(s => s.module === module);
        if (!own && having?.includes(module)) throw scaleUnknown(pid, "no answer");
        max = own ? own.bytes[byte] * times : 0;
      }
    }
    return { value: Math.round(decodeSensor(def, bytes, max) * 100) / 100, unit: def.unit, ...(module ? { module } : {}) };
  };

  return { read, modulesWith, forget };
}

export function requireBytes(bytes: number[], count: number, command: string): void {
  if (bytes.length < count) throw new Error(`Incomplete response to "${command}": expected ${count} bytes, got ${bytes.length}`);
  if (command !== "0902" && bytes.length !== count) throw new Error(`Ambiguous response to "${command}": expected ${count} bytes, got ${bytes.length}`);
}
