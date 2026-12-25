import { Elm327 } from "./elm327.js";
import { connectionBroke } from "./hints.js";
import { carReader, type CollectOptions } from "./readings.js";
import { partsOf } from "./report-text.js";
import type { Transport } from "./stream.js";

type Problem = { error?: string };
/**
 * Why nothing could be read, for a page that has words of its own: the adapter could not be opened or did not answer; the connection
 * broke; the adapter answers, but the car does not; the user stopped it. A part of a report has "lost", too, in its data.
 */
export type Reason = "no_adapter" | "lost" | "silent" | "stopped" | "other";
export type CarReading = { report: Record<string, unknown> } | { problem: { error: string; reason: Reason } };

/** `started`: the adapter has answered. ATZ is the first that it gets, so without an answer to that there was nothing to lose. */
function reasonOf(error: string, started: boolean): Reason {
  if (/^The report was stopped/.test(error)) return "stopped";
  if (connectionBroke(error) && (started || !error.includes('"ATZ"'))) return "lost";
  if (!started) return /^Adapter rejected AT\w+: \?/.test(error) ? "other" : "no_adapter"; // "?": an adapter, but one that lacks a command
  return /UNABLE TO CONNECT|BUS INIT|NO DATA|^The car did not answer/.test(error) ? "silent" : "other";
}

/**
 * Reads the car once, as read_diagnostic_report does, and closes the connection. A problem instead of a report in which
 * nothing could be read; nextStep() (hints.ts) says what to do about it. There is no time limit: whoever waits here can
 * stop it with `signal`.
 */
export async function readCar(transport: Transport, { mock = false, signal, ...options }: { mock?: boolean } & CollectOptions = {}): Promise<CarReading> {
  const elm = new Elm327(transport);
  const reader = carReader({ elm, mock }, { reportSeconds: Infinity });
  // The adapter comes first, and its start may fail once: otherwise that would cost the first part of the report, the codes.
  const start = () => elm.at("ATI");
  let started = false;
  const read = async () => {
    try {
      await start().catch(cause => start().catch(() => { throw cause; }));
      started = true;
    } catch (err) {
      if (!signal?.aborted) return { failure: reader.fail(err) };
    }
    return reader.collectReport({ ...options, signal });
  };
  // Not only after the current part, which can take half a minute.
  const stop = () => void elm.retire().catch(() => undefined);
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const collected = await read();
    let problem: Problem | undefined;
    if ("failure" in collected) problem = JSON.parse(collected.failure.content[0].text);
    else if (partsOf(collected.report).includes("read")) return { report: { schema_version: 1, ...collected.report } };
    else problem = Object.values(collected.report.sections as Record<string, { is_error: boolean; data: Problem }>).find(({ is_error }) => is_error)?.data;
    const error = problem?.error ?? "The car did not answer.";
    return { problem: { error, reason: reasonOf(error, started) } };
  } finally {
    signal?.removeEventListener("abort", stop);
    await elm.close().catch(() => undefined);
  }
}
