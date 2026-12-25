#!/usr/bin/env node
import { Console } from "node:console";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Elm327 } from "./elm327.js";
import { parseConnection } from "./connection.js";
import { closeBle } from "./ble.js";
import { buildServer } from "./server.js";
import { runDemo } from "./demo.js";
import { MOCK_SCENARIOS, type MockScenario } from "./mock.js";
import { formatPortList, listSerialPorts } from "./ports.js";
import { runCheck, type CheckTarget } from "./check.js";
import { findAdapters } from "./discover.js";
import { RecordingTransport } from "./record.js";
import { helpText, unknownArgumentError, unknownArguments } from "./cli.js";
import { VERSION } from "./version.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(helpText());
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    console.log(VERSION);
    return;
  }
  const unknown = unknownArguments(args);
  if (unknown.length) throw unknownArgumentError(unknown);
  if (process.argv.includes("--list-ports")) {
    const others = args.filter(arg => arg.startsWith("--") && arg !== "--list-ports");
    if (others.length) throw new Error(`--list-ports cannot be combined with ${others.join(", ")}`);
    console.log(formatPortList(await listSerialPorts()));
    return;
  }
  if (process.argv.includes("--check")) {
    const others = ["--demo", "--summary", "--lang", "--scenario"].filter(flag => process.argv.includes(flag));
    if (others.length) throw new Error(`--check cannot be combined with ${others.join(", ")}`);
    await check();
    // The Bluetooth library keeps the process running after the adapter is closed.
    if (process.argv.includes("--ble") || connectionIsBle()) exit();
    return;
  }
  if (process.argv.includes("--record")) throw new Error("--record requires --check");
  if (process.argv.includes("--wifi")) throw new Error("--wifi requires --check");
  if (process.argv.includes("--ble")) throw new Error("--ble requires --check");
  const langIndex = process.argv.indexOf("--lang");
  let lang: "en" | "ja" = "en";
  if (langIndex !== -1) {
    if (!process.argv.includes("--demo") || !process.argv.includes("--summary")) throw new Error("--lang requires --demo --summary");
    if (process.argv.indexOf("--lang", langIndex + 1) !== -1) throw new Error("Specify --lang only once");
    const value = process.argv[langIndex + 1];
    if (value !== "en" && value !== "ja") throw new Error("--lang requires en or ja");
    lang = value;
  }
  const scenarioIndex = process.argv.indexOf("--scenario");
  let scenario: MockScenario = "catalyst";
  if (scenarioIndex !== -1) {
    if (!process.argv.includes("--demo")) throw new Error("--scenario requires --demo; for the MCP server, set OBD2MCP_MOCK_SCENARIO");
    if (process.argv.indexOf("--scenario", scenarioIndex + 1) !== -1) throw new Error("Specify --scenario only once");
    const value = process.argv[scenarioIndex + 1];
    if (!MOCK_SCENARIOS.includes(value as MockScenario)) throw new Error(`--scenario requires one of ${MOCK_SCENARIOS.join(", ")}`);
    scenario = value as MockScenario;
  }
  if (process.argv.includes("--demo")) {
    if (process.argv.includes("--connection")) throw new Error("--demo always uses a mock vehicle; do not combine it with --connection");
    await runDemo(process.argv.includes("--summary"), lang, scenario);
    return;
  }
  if (process.argv.includes("--summary")) throw new Error("--summary requires --demo");
  // stdout carries MCP messages only, but the Bluetooth library prints warnings with console.log.
  globalThis.console = new Console(process.stderr);
  const { transport, mock } = parseConnection(process.argv, process.env);
  const elm = new Elm327(transport);
  const server = buildServer(elm, mock);
  await server.connect(new StdioServerTransport());
  console.error(`obd2-mcp ready — connection: ${transport.describe()}`);
  // The client is gone when stdin ends, stdout breaks or the SDK closes the connection. Requests in progress are
  // dropped. Without this, an open adapter or the Bluetooth library would keep the process running.
  await new Promise<void>(resolve => {
    for (const event of ["end", "close"]) process.stdin.once(event, () => resolve());
    process.stdout.on("error", () => resolve());
    server.server.onclose = resolve;
  });
  await Promise.allSettled([server.close(), closeBle()]);
  exit();
}

/** Exit after everything written to stdout has been handed over. */
function exit(): void {
  process.stdout.write("", () => process.exit());
}

function connectionIsBle(): boolean {
  const index = process.argv.indexOf("--connection");
  const spec = index !== -1 ? process.argv[index + 1] : process.env.OBD2MCP_CONNECTION?.trim();
  return spec?.startsWith("ble:") ?? false;
}

/** --record <file>: a new file for what the check sends and receives. Undefined without the option. */
function recordingFile(): string | undefined {
  const index = process.argv.indexOf("--record");
  if (index === -1) return undefined;
  if (process.argv.includes("--record", index + 1)) throw new Error("Specify --record only once");
  const path = process.argv[index + 1];
  if (!path || path.startsWith("--")) throw new Error("--record needs the name of a new file, for example --record my-car.txt");
  if (existsSync(path)) throw new Error(`${path} is there already. Choose another name, so that no recording is lost.`);
  if (!existsSync(dirname(path))) throw new Error(`There is no folder ${dirname(path)} for the recording.`);
  return path;
}

/** Run the check, with a recording if one is wanted. */
async function checkWith(target: CheckTarget): Promise<void> {
  const path = recordingFile();
  const recording = path === undefined ? undefined : new RecordingTransport(target, path);
  console.log(await runCheck(recording ? { ...target, transport: recording } : target));
  if (!recording) return;
  const problem = recording.end();
  if (problem) process.exitCode = 1;
  console.error(problem ? `The recording in ${path} is not complete: ${problem}` : `Recorded in ${path}. Read it before you share it; you can attach it to your report.`);
}

/** obd2-mcp --check: use the given connection, or find the adapter, then run the read-only check. */
async function check(): Promise<void> {
  recordingFile(); // a mistake in the name shows before the search for the adapter
  const given = process.argv.includes("--connection") || (process.env.OBD2MCP_CONNECTION?.trim() ?? "") !== "";
  if (given) {
    const { transport, mock } = parseConnection(process.argv, process.env);
    const kind = transport.describe().split(":")[0];
    console.error("Checking the adapter (read-only; no VIN or chassis number, no clearing)…");
    await checkWith({ transport, mock, kind, how: process.argv.includes("--connection") ? "--connection" : "OBD2MCP_CONNECTION" });
    return;
  }
  const wifi = process.argv.includes("--wifi");
  const ble = process.argv.includes("--ble");
  const kinds = ["USB", "Bluetooth", ...(wifi ? ["WiFi"] : []), ...(ble ? ["Bluetooth LE"] : [])];
  console.error(`Looking for the adapter (${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]})…`);
  const result = await findAdapters({ wifi, ble });
  for (const note of result.notes ?? []) console.error(note);
  const found = result.found[0];
  if (!found) {
    const like = result.checked.find(r => r.status === "elm327_like");
    console.log([
      ...(like ? [`${like.connection} answers like an ELM327 adapter, but its name is not known: ${like.adapter}. If it is yours, run obd2-mcp --check --connection ${like.connection}${like.baud && like.baud !== 38400 ? ` with the environment variable OBD2MCP_BAUD=${like.baud}` : ""}`] : []),
      like ? "Otherwise no adapter answered." : "No adapter answered.",
      "- Plug the adapter into the car and turn the ignition on.",
      "- Bluetooth: pair it in the operating system settings first. WiFi: join its network and add --wifi.",
      "- Bluetooth LE only (often sold for iPhone): add --ble (experimental; needs an extra package, see docs/adapters.md).",
      "- Or give the connection: obd2-mcp --check --connection serial:COM3 (see obd2-mcp --list-ports).",
    ].join("\n"));
    process.exitCode = 1;
    return;
  }
  const env = { ...process.env, ...(found.baud ? { OBD2MCP_BAUD: String(found.baud) } : {}) };
  const { transport, mock } = parseConnection(["--connection", found.connection], env);
  console.error("Found an adapter. Checking it (read-only; no VIN or chassis number, no clearing)…");
  await checkWith({ transport, mock, kind: found.connection.split(":")[0], how: "found automatically" });
}

main().catch(err => {
  // A wrong option or a missing file is said in one sentence. The place in the program only helps when the program itself is wrong.
  const expected = err instanceof Error && err.constructor === Error;
  console.error("obd2-mcp failed to start:", expected ? err.message : err);
  process.exit(1);
});
