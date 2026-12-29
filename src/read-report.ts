import type { CheckTarget } from "./check.js";
import { nextStep } from "./hints.js";
import { saveReport } from "./history.js";
import { readCar } from "./read-car.js";
import { renderReport, type ReportLanguage } from "./report-text.js";
import { unitSystem, type UnitSystem } from "./units.js";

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
  /** Every trouble code of the report once: stored, seen once and permanent ones, of all control modules. */
  codes?: string[];
  /** Why nothing could be read, and what to do; or why the report could not be kept. */
  problem?: string;
}

/** The page that explains codes to the owner of a car. The codes stand behind the #, which a browser does not send to the website. */
const ABOUT_CODES = "https://shoka-jp.github.io/automotive-ai-skills/tools/trouble-codes";

/**
 * What stands below the report, in its language. "unplug" is for whoever sits in the car now. The report itself does not
 * say it: a workshop gets it, and it is read again weeks later.
 */
export const BELOW: Record<ReportLanguage, { nothing: string; check: string; kept: (folder: string, text: string, data: string) => string; attach: string; copy: string; save: string; simulated: string; codes: (codes: string[]) => string; unplug: string }> = {
  en: {
    nothing: "Nothing could be read, so there is no report.",
    check: "If that does not help, obd2-mcp --check shows which step fails, and what can be said about the adapter.",
    kept: (folder, text, data) => `Kept in the folder ${folder}: ${text} (to read, and to attach) and ${data} (the data, for obd2-mcp).`,
    attach: "To ask about it later, attach the .txt file to a chat with Claude or another AI app.",
    copy: "To ask about it later, copy this text into a chat with Claude or another AI app.",
    save: "With --save car-reports it is also kept as a file.",
    simulated: "The report of a simulated car is not kept.",
    codes: codes => `Once you are online, this page explains many trouble codes: what they mean, what to look at first and what to ask a workshop. The codes behind the # are not sent to the website.\n${ABOUT_CODES}.html#${codes.join(",")}`,
    unplug: "When you are done, switch the ignition off and unplug the adapter before you drive. It can get in the way of your feet and, left in, drain the battery.",
  },
  ja: {
    nothing: "何も読み取れなかったため、レポートはありません。",
    check: "それでも読めないときは、obd2-mcp --check を実行してください。どの手順で失敗したかと、アダプタについて分かることが、英語で表示されます。",
    kept: (folder, text, data) => `フォルダ ${folder} に保存しました：${text}（読む・添付するためのファイル）、${data}（obd2-mcpが使うデータ）`,
    attach: "後で聞くときは、.txtのファイルを、ClaudeなどのAIアプリのチャットに添付してください。",
    copy: "後で聞くときは、この文章をコピーして、ClaudeなどのAIアプリのチャットに貼り付けてください。",
    save: "--save car-reports を付けると、ファイルにも残ります。",
    simulated: "模擬の車のレポートは保存しません。",
    codes: codes => `ネットにつながったら、次のページを開いてください。多くの故障コードについて、意味、先に見られる所、整備工場で聞くことが分かります。#の後ろの番号は、サイトには送られません。\n${ABOUT_CODES}.ja.html#${codes.join(",")}`,
    unplug: "終わったらイグニッションをOFFにし、走る前にアダプタを抜いてください。足もとのじゃまになり、挿したままだとバッテリーが上がることもあります。",
  },
};

/** Why nothing could be read, and what to do. In Japanese that comes first, because the error itself is English. */
function reasonFor(error: string, connection: string, lang: ReportLanguage): string {
  const step = nextStep(error, connection, { lang, where: "terminal" });
  if (lang === "en") return step ? `${error}\n${step}` : error;
  return `${step ?? "アダプタが奥まで挿さっているか、イグニッションがONになっているかを確かめて、もう一度実行してください。"}\nエラーの原文（英語）：${error}`;
}

/** The search found no adapter. `like` answers like one, but under a name that is not known. */
export function notFound(command: string, lang: ReportLanguage, like?: { connection: string; adapter?: string; baud?: number }): string {
  const speed = like?.baud && like.baud !== 38400 ? `OBD2MCP_BAUD=${like.baud}` : undefined;
  return (lang === "en" ? [
    ...(like ? [`${like.connection} answers like an ELM327 adapter, but its name is not known: ${like.adapter}. If it is yours, run obd2-mcp ${command} --connection ${like.connection}${speed ? ` with the environment variable ${speed}` : ""}`] : []),
    like ? "Otherwise no adapter answered." : "No adapter answered.",
    "- Plug the adapter into the car and turn the ignition on.",
    "- Bluetooth: pair it in the operating system settings first. WiFi: join its network and add --wifi.",
    "- Bluetooth LE only (often sold for iPhone): add --ble (experimental; needs an extra package, see docs/adapters.md). With nothing to install: https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html in Chrome, on Windows, macOS or an Android phone; do not pair the adapter for it (nobody has tried it with a real one yet).",
    `- Or give the connection: obd2-mcp ${command} --connection serial:COM3 (see obd2-mcp --list-ports).`,
  ] : [
    ...(like ? [`${like.connection} はELM327アダプタのように応答しましたが、obd2-mcpの知らない名前（${like.adapter}）です。ご自分のアダプタなら、${speed ? `環境変数 ${speed} を設定して、` : ""}obd2-mcp ${command} --lang ja --connection ${like.connection} を実行してください。`] : []),
    like ? "ほかに応答したアダプタはありません。" : "アダプタが見つかりませんでした。",
    "- アダプタを車に挿し、イグニッションをONにしてください。",
    "- Bluetooth：先にパソコンの設定でペアリングします。WiFi：アダプタのWiFiにつなぎ、--wifi を付けます。",
    "- Bluetooth LEだけのアダプタ（iPhone向けに多い）：--ble を付けます（実験的。追加のパッケージが必要です。docs/adapters.md 参照）。何も入れずに読むなら、WindowsかmacOSかAndroidのChromeで https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html を開きます。アダプタはペアリングしません（本物のアダプタでは、まだだれも試していません）。",
    `- または、つなぐ先を指定します：obd2-mcp ${command} --lang ja --connection serial:COM3（名前は obd2-mcp --list-ports で分かります）。`,
  ]).join("\n");
}

/** What the car has named, in the order of the report. A list that is not there names nothing. */
function codesOf(report: Record<string, unknown>): string[] {
  const sections = report.sections as Record<string, { data?: Record<string, unknown> } | undefined>;
  const parts = ["read_dtcs", "read_permanent_dtcs"].flatMap(name => {
    const data = sections[name]?.data ?? {};
    return [data, ...(Array.isArray(data.modules) ? (data.modules as Record<string, unknown>[]) : [])];
  });
  const lists = ["stored_dtcs", "stored_dtcs_incomplete", "pending_dtcs", "permanent_dtcs"].flatMap(key => parts.map(part => part[key]));
  // When the lists could not be read, the freeze frame can still name the code that stored it.
  const frame = sections.read_freeze_frame?.data?.freeze_frame as { dtc?: unknown } | null | undefined;
  return [...new Set([...lists.flat(), frame?.dtc].filter((code): code is string => typeof code === "string"))];
}

export async function readReport(target: CheckTarget, language: ReportLanguage, folder: string | undefined, tell: (step: string) => void = () => {}, units: UnitSystem = unitSystem(process.env)): Promise<ReadReport> {
  const read = await readCar(target.transport, { mock: target.mock, progress: (_, __, ___, message) => tell(message) });
  if ("problem" in read) return { saved: [], problem: reasonFor(read.problem.error, target.transport.describe(), language) };
  const { report } = read;
  const text = renderReport(report, language, units);
  const codes = codesOf(report);
  if (!folder || target.mock) return { text, saved: [], codes };
  const kept = saveReport(folder, report, text);
  if ("file" in kept) return { text, saved: [kept.text!, kept.file], codes };
  const [, code] = /\((\w+)\)/.exec(kept.error) ?? [];
  return { text, saved: [], codes, problem: language === "ja" ? `レポートを保存できませんでした${code ? `（${code}）` : ""}。` : kept.error };
}
