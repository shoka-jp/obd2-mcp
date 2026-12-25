import { aboutItself, anonymous, connectionOf, IN_A_BROWSER, isSimulated, type CheckTarget } from "./check-car.js";
import type { Transport } from "./stream.js";
import { NOT_SHOWN, withoutLateNumber } from "./vin.js";

export interface RecordingOptions { command?: "--check" | "--report"; program?: string; now?: () => number; write?: (line: string) => void }

/**
 * Writes down what was sent to the adapter and what came back, so that a
 * problem with a real car can be looked into, and tried again, without that car (test/replay.mjs plays such a file back). Nothing
 * more is sent for it. In a page the lines are in a list; in a terminal they go into a file (record.ts).
 *
 * One line for each message: the seconds since the start, then ">" and what was sent, "<" and what came back, or "!" and why
 * nothing came back. A line end inside a message is written as \r, any other unusual character as \xNN. "# end" stands at the
 * end: without it, the program was stopped or could not write.
 */
export class Recording implements Transport {
  /** What has been written down, unless `write` gets it. */
  readonly lines: string[] = [];
  private readonly inner: Transport;
  private readonly started: number;
  private readonly now: () => number;
  private readonly write: (line: string) => void;

  /** `command`: whether a check or a report is recorded, in the words of a terminal. `program`: what reads the car, and where. */
  constructor(target: CheckTarget, { command = "--check", program = IN_A_BROWSER, now = () => performance.now(), write = line => { this.lines.push(line); } }: RecordingOptions = {}) {
    this.inner = target.transport;
    this.now = now;
    this.write = write;
    this.started = now();
    this.write(`# ${program} · recording of ${command} · ${isSimulated(target) ? "simulated car" : connectionOf(target)}`);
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

  /** The car has been read. */
  end(): void {
    this.write("# end");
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
}

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** What the car says is needed as it is. Neither command asks for its number, but the answer to an earlier program can arrive late. */
const forEverybody = (cmd: string, answer: string): string =>
  /^09 ?02/.test(cmd) ? NOT_SHOWN : cmd.startsWith("AT") ? aboutItself(answer) : withoutLateNumber(answer, cmd.startsWith("09"));

const printable = (text: string): string =>
  text.replace(/[^ -[\]-~]/g, c => (c === "\r" ? "\\r" : c === "\n" ? "\\n" : c === "\\" ? "\\\\" : `\\x${(c.charCodeAt(0) & 0xff).toString(16).padStart(2, "0")}`));
