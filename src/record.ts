import { closeSync, openSync, writeSync } from "node:fs";
import { PROGRAM, type CheckTarget } from "./check.js";
import { messageOf, Recording } from "./recording.js";

/** `obd2-mcp --check --record <file>`, also with --report: a recording that goes into a new file. */
export class RecordingTransport extends Recording {
  private readonly finish: () => string | undefined;

  constructor(target: CheckTarget, path: string, command?: "--check" | "--report", now?: () => number) {
    const file = openSync(path, "wx"); // never overwrites an earlier recording
    let problem: string | undefined;
    /** A full disk ends the recording, but not the reading. */
    const attempt = (action: () => void): void => {
      try {
        action();
      } catch (err) {
        problem ??= messageOf(err);
      }
    };
    super(target, { command, program: PROGRAM, now, write: line => { if (problem === undefined) attempt(() => writeSync(file, `${line}\n`)); } });
    this.finish = () => {
      attempt(() => closeSync(file));
      return problem;
    };
  }

  /** The car has been read: nothing more is written. Returns why the recording is not complete, if something could not be written. */
  override end(): string | undefined {
    super.end();
    return this.finish();
  }
}
