import { closeSync, openSync, writeSync } from "node:fs";
import { anonymous, PROGRAM, type CheckTarget } from "./check.js";
import type { Transport } from "./transport.js";
import { NOT_SHOWN, withoutLateNumber } from "./vin.js";

/**
 * `obd2-mcp --check --record <file>`, also with --report: writes down what was sent to the adapter and what came back, so that a
 * problem with a real car can be looked into, and tried again, without that car (test/replay.mjs plays such a file back). Nothing
 * more is sent for it.
 *
 * One line for each message: the seconds since the start, then ">" and what was sent, "<" and what came back, or "!" and why
 * nothing came back. A line end inside a message is written as \r, any other unusual character as \xNN. "# end" stands at the
 * end: without it, the program was stopped or could not write.
 */
export class RecordingTransport implements Transport {
  private readonly inner: Transport;
  private readonly file: number;
  private readonly started: number;
  private problem?: string;

  constructor(target: CheckTarget, path: string, command: "--check" | "--report" = "--check", private readonly now: () => number = () => performance.now()) {
    this.inner = target.transport;
    this.file = openSync(path, "wx"); // never overwrites an earlier recording
    this.started = now();
    this.write(`# ${PROGRAM} · recording of ${command} · ${target.mock ? "simulated car" : `${target.kind} (${target.how})`}`);
    this.write("# Holds trouble codes, sensor values, and names and software numbers of the control modules. No VIN or chassis number was asked for, and no codes were cleared.");
    this.write("# seconds, then > sent, < received, ! no answer");
  }

  get hadNul(): boolean | undefined {
    return this.inner.hadNul;
  }

  describe(): string {
    return this.inner.describe();
  }

  open(): Promise<void> {
    return this.note(() => this.inner.open());
  }

  async sendRaw(cmd: string, timeoutMs?: number): Promise<string> {
    this.line(">", cmd);
    const answer = await this.note(() => this.inner.sendRaw(cmd, timeoutMs));
    this.line("<", `${printable(forEverybody(cmd, answer))}${this.inner.hadNul ? " (with NUL)" : ""}`);
    return answer;
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  /** The car has been read: nothing more is written. Returns why the recording is not complete, if something could not be written. */
  end(): string | undefined {
    this.write("# end");
    this.attempt(() => closeSync(this.file));
    return this.problem;
  }

  /** Errors name the port or the address, which nobody else needs to know. */
  private async note<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (err) {
      this.line("!", printable(anonymous(messageOf(err))));
      throw err;
    }
  }

  private line(mark: string, text: string): void {
    this.write(`${((this.now() - this.started) / 1000).toFixed(3)} ${mark} ${text}`);
  }

  private write(line: string): void {
    if (this.problem === undefined) this.attempt(() => writeSync(this.file, `${line}\n`));
  }

  /** A full disk ends the recording, but not the reading. */
  private attempt(action: () => void): void {
    try {
      action();
    } catch (err) {
      this.problem ??= messageOf(err);
    }
  }
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * What the car says is needed as it is. Neither command asks for its number, but the answer to an earlier program can arrive
 * late, in front of the adapter's name. That name is the adapter's own text, which can hold an address, too.
 */
const forEverybody = (cmd: string, answer: string): string =>
  /^09 ?02/.test(cmd) ? NOT_SHOWN : withoutLateNumber(cmd.startsWith("AT") ? anonymous(answer).replace(/(?:[\dA-F][: ]?){12,}/gi, "<data>") : answer);

const printable = (text: string): string =>
  text.replace(/[^ -[\]-~]/g, c => (c === "\r" ? "\\r" : c === "\n" ? "\\n" : c === "\\" ? "\\\\" : `\\x${(c.charCodeAt(0) & 0xff).toString(16).padStart(2, "0")}`));
