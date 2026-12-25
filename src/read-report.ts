import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PATIENCE, type CheckTarget } from "./check.js";
import { Elm327 } from "./elm327.js";
import { atTerminal } from "./hints.js";
import { saveReport } from "./history.js";
import { renderReport, type ReportLanguage } from "./report-text.js";
import { buildServer } from "./server.js";
import { unitSystem } from "./units.js";
import { VERSION } from "./version.js";

/**
 * `obd2-mcp --report`: read the car without an AI app, for example where there is no internet, and ask about it later. It takes
 * the same readings as read_diagnostic_report and shows the same text as format_diagnostic_report: no VIN or chassis number,
 * no port or address. With a folder, the report is kept there as text for people (.txt) and as data (.json), which a server with
 * the same report folder finds.
 */
export interface ReadReport {
  /** Undefined when nothing at all was read, for example because the adapter did not answer. */
  text?: string;
  /** The names of the files in the folder. */
  saved: string[];
  /** Why nothing could be read, and what to do; or why the report could not be kept. */
  problem?: string;
}

/** What stands below the report, in its language. Errors and their next steps come from the server, in English. */
export const BELOW: Record<ReportLanguage, { nothing: string; check: string; kept: (folder: string, text: string, data: string) => string; attach: string; copy: string; save: string; simulated: string }> = {
  en: {
    nothing: "Nothing could be read, so there is no report.",
    check: "If that does not help, obd2-mcp --check shows which step fails, and what can be said about the adapter.",
    kept: (folder, text, data) => `Kept in the folder ${folder}: ${text} (to read, and to attach) and ${data} (the data, for obd2-mcp).`,
    attach: "To ask about it later, attach the .txt file to a chat with Claude or another AI app.",
    copy: "To ask about it later, copy this text into a chat with Claude or another AI app.",
    save: "With --save car-reports it is also kept as a file.",
    simulated: "The report of a simulated car is not kept.",
  },
  ja: {
    nothing: "何も読み取れなかったため、レポートはありません。アダプタが奥まで挿さっているか、イグニッションがONになっているかを確かめて、もう一度実行してください。くわしい理由（英語）：",
    check: "それでも読めないときは、obd2-mcp --check を実行してください。どの手順で失敗したかと、アダプタについて分かることが、英語で表示されます。",
    kept: (folder, text, data) => `フォルダ ${folder} に保存しました：${text}（読む・添付するためのファイル）、${data}（obd2-mcpが使うデータ）`,
    attach: "後で聞くときは、.txtのファイルを、ClaudeなどのAIアプリのチャットに添付してください。",
    copy: "後で聞くときは、この文章をコピーして、ClaudeなどのAIアプリのチャットに貼り付けてください。",
    save: "--save car-reports を付けると、ファイルにも残ります。",
    simulated: "模擬の車のレポートは保存しません。",
  },
};

type Data = Record<string, unknown> & { error?: string; hint?: string };
type Section = { is_error?: boolean; data?: Data };

/** These sections are no error when the car stays silent, but then they hold nothing. */
const HOLDS_SOMETHING: Record<string, (data: Data) => boolean> = {
  read_permanent_dtcs: data => Array.isArray(data.permanent_dtcs),
  read_freeze_frame: data => Boolean(data.freeze_frame) || String(data.note).startsWith("No freeze frame stored"),
  read_live_data: data => Object.values((data.live_data ?? {}) as Record<string, object>).some(sensor => "value" in sensor),
};

export async function readReport(target: CheckTarget, language: ReportLanguage, folder: string | undefined, tell: (step: string) => void = () => {}): Promise<ReadReport> {
  // The folder is not for the server: it would also keep a report in which nothing could be read.
  const server = buildServer(new Elm327(target.transport), target.mock, { reportDir: null, reportSeconds: Infinity });
  const client = new Client({ name: "obd2-mcp-report", version: VERSION });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  let report: Record<string, unknown>;
  try {
    const result = await client.callTool({ name: "read_diagnostic_report", arguments: {} }, undefined, { ...PATIENCE, onprogress: ({ message }) => message && tell(message) });
    report = JSON.parse((result.content as Array<{ text: string }>)[0].text);
  } finally {
    await client.close();
    await server.close();
  }
  const sections = Object.entries((report.sections ?? {}) as Record<string, Section>);
  if (!sections.some(([name, { is_error, data = {} }]) => !is_error && (HOLDS_SOMETHING[name]?.(data) ?? true))) {
    const { error, hint } = sections.find(([, { is_error }]) => is_error)?.[1].data ?? (report as Data);
    return { saved: [], problem: [error ?? "The car did not answer.", ...(hint ? [atTerminal(hint)] : [])].join("\n") };
  }
  delete report.session_report_number; // it is the only one
  const text = renderReport(report, language, unitSystem(process.env));
  if (!folder || target.mock) return { text, saved: [] };
  const kept = saveReport(folder, report, text);
  return "file" in kept ? { text, saved: [kept.text!, kept.file] } : { text, saved: [], problem: kept.error };
}
