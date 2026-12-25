import { closeSync, openSync, writeSync } from "node:fs";
import { scrub } from "./check.js";
import type { Transport } from "./transport.js";
import { VERSION } from "./version.js";

/**
 * `obd2-mcp --check --record <file>`: writes down what was sent to the adapter and what came back, so that a problem with a real
 * car can be looked into, and tried again, without that car (test/replay.mjs plays such a file back). Nothing more is sent for it.
 *
 * One line for each message: the seconds since the start, then ">" and what was sent, "<" and what came back, or "!" and why
 * nothing came back. A line end inside a message is written as \r, any other unusual character as \xNN.
 */
export class RecordingTransport implements Transport {
  private readonly file: number;
  private readonly started: number;

  constructor(private readonly inner: Transport, path: string, private readonly now: () => number = () => Date.now()) {
    this.file = openSync(path, "wx"); // never overwrites an earlier recording
    this.started = now();
    this.write(`# obd2-mcp ${VERSION}, recording of --check. Read-only: no VIN or chassis number was asked for, and no codes were cleared.`);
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
    this.line(">", printable(cmd));
    const answer = await this.note(() => this.inner.sendRaw(cmd, timeoutMs));
    // The check does not ask for the number of the car. If something else ever does, the answer stays out of the file.
    this.line("<", /^09 ?02/.test(cmd) ? "(not written: it can hold the VIN or chassis number)" : `${printable(answer)}${this.inner.hadNul ? " (with NUL)" : ""}`);
    return answer;
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  /** The check is over: nothing more is written. */
  end(): void {
    closeSync(this.file);
  }

  /** Errors name the port or the address, which nobody else needs to know. */
  private async note<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (err) {
      this.line("!", scrub(err instanceof Error ? err.message : String(err)));
      throw err;
    }
  }

  private line(mark: string, text: string): void {
    this.write(`${((this.now() - this.started) / 1000).toFixed(3)} ${mark} ${text}`);
  }

  private write(line: string): void {
    writeSync(this.file, `${line}\n`);
  }
}

const printable = (text: string): string =>
  text.replace(/[^ -[\]-~]/g, c => (c === "\r" ? "\\r" : c === "\n" ? "\\n" : c === "\\" ? "\\\\" : `\\x${(c.charCodeAt(0) & 0xff).toString(16).padStart(2, "0")}`));
