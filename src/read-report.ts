import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CheckTarget } from "./check.js";
import { Elm327 } from "./elm327.js";
import { buildServer } from "./server.js";
import { VERSION } from "./version.js";

/**
 * `obd2-mcp --report`: read the car without an AI app, for example where there is no internet, and ask about it later. It takes
 * the same readings as read_diagnostic_report and prints the same text as format_diagnostic_report: no VIN or chassis number,
 * no port or address. With a folder, the report is kept there as text for people (.md) and as data (.json), which a server with
 * the same report folder finds when it starts.
 */
export interface ReadReport {
  text: string;
  /** The names of the files in the folder. */
  saved: string[];
  /** Why the report could not be kept, or why nothing could be read. */
  problem?: string;
  /** Nothing at all was read, for example because the adapter did not answer. */
  nothing: boolean;
}

type Data = Record<string, unknown> & { error?: string; hint?: string };
type Section = { is_error?: boolean; data?: Data };

/** These sections are no error when the car stays silent, but then they hold nothing. */
const HOLDS_SOMETHING: Record<string, (data: Data) => boolean> = {
  read_permanent_dtcs: data => Array.isArray(data.permanent_dtcs),
  read_freeze_frame: data => Boolean(data.freeze_frame) || String(data.note).startsWith("No freeze frame stored"),
  read_live_data: data => Object.values((data.live_data ?? {}) as Record<string, object>).some(sensor => "value" in sensor),
};

export async function readReport(target: CheckTarget, language: "en" | "ja", folder: string | undefined, tell: (step: string) => void = () => {}): Promise<ReadReport> {
  const server = buildServer(new Elm327(target.transport), target.mock, { reportDir: folder ?? null });
  const client = new Client({ name: "obd2-mcp-report", version: VERSION });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { onprogress: ({ message }) => message && tell(message) });
    return (result.content as Array<{ type: string; text?: string }>).find(c => c.type === "text")?.text ?? "";
  };
  try {
    const report = JSON.parse(await call("read_diagnostic_report")) as Record<string, unknown>;
    const sections = Object.entries((report.sections ?? {}) as Record<string, Section>);
    const text = await call("format_diagnostic_report", { language });
    if (!sections.some(([name, { is_error, data }]) => !is_error && (HOLDS_SOMETHING[name]?.(data ?? {}) ?? true))) {
      const { error, hint } = sections.find(([, { is_error }]) => is_error)?.[1].data ?? (report as Data);
      return { text, saved: [], nothing: true, problem: [error, hint].filter(Boolean).join(" ") || "The car did not answer." };
    }
    const file = typeof report.saved_as === "string" ? report.saved_as : undefined;
    if (!folder || !file) return { text, saved: [], nothing: false, ...(typeof report.history_error === "string" ? { problem: report.history_error } : {}) };
    const readable = file.replace(/\.json$/, ".md");
    writeFileSync(join(folder, readable), `${text}\n`, { encoding: "utf8", flag: "wx" });
    return { text, saved: [readable, file], nothing: false };
  } finally {
    await client.close();
    await server.close();
  }
}
