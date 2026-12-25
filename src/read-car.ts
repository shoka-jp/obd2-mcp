import { Elm327 } from "./elm327.js";
import { carReader, type CollectOptions } from "./readings.js";
import { partsOf } from "./report-text.js";
import type { Transport } from "./stream.js";

type Problem = { error?: string; hint?: string };
export type CarReading = { report: Record<string, unknown> } | { problem: { error: string; hint?: string } };

/**
 * Reads the car once, as read_diagnostic_report does, and closes the connection. A problem instead of a report in which
 * nothing could be read. There is no time limit: whoever waits here can stop it with `signal`.
 */
export async function readCar(transport: Transport, { mock = false, signal, ...options }: { mock?: boolean } & CollectOptions = {}): Promise<CarReading> {
  const elm = new Elm327(transport);
  const reader = carReader({ elm, mock }, { reportSeconds: Infinity });
  // The adapter comes first, and its start may fail once: otherwise that would cost the first part of the report, the codes.
  const start = () => elm.at("ATI");
  const read = async () => {
    try {
      await start().catch(cause => start().catch(() => { throw cause; }));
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
    return { problem: { error: problem?.error ?? "The car did not answer.", ...(problem?.hint ? { hint: problem.hint } : {}) } };
  } finally {
    signal?.removeEventListener("abort", stop);
    await elm.close().catch(() => undefined);
  }
}
