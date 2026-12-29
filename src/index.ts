#!/usr/bin/env node
import { Console } from "node:console";
import { existsSync, statSync } from "node:fs";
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
import { reportDir } from "./history.js";
import { BELOW, notFound, readReport } from "./read-report.js";
import { RecordingTransport } from "./record.js";
import { helpText, unknownArgumentError, unknownArguments } from "./cli.js";
import { unitSystem, type UnitSystem } from "./units.js";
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
  const command = process.argv.includes("--check") ? "--check" : process.argv.includes("--report") ? "--report" : undefined;
  if (command) {
    const others = ["--demo", "--summary", "--scenario", ...(command === "--check" ? ["--report", "--lang", "--save", "--units"] : [])].filter(flag => process.argv.includes(flag));
    if (others.length) throw new Error(`${command} cannot be combined with ${others.join(", ")}`);
    globalThis.console = new Console(process.stderr); // what is read goes to stdout, without the warnings of the Bluetooth library
    await readWithout(command);
    // The Bluetooth library keeps the process running after the adapter is closed.
    if (process.argv.includes("--ble") || connectionIsBle()) exit();
    return;
  }
  for (const flag of ["--record", "--wifi", "--ble"]) if (process.argv.includes(flag)) throw new Error(`${flag} requires --check or --report`);
  if (process.argv.includes("--save")) throw new Error("--save requires --report");
  if (process.argv.includes("--lang") && !(process.argv.includes("--demo") && process.argv.includes("--summary"))) throw new Error("--lang requires --demo --summary or --report");
  const lang = language();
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
    if (process.argv.includes("--units") && !process.argv.includes("--summary")) throw new Error("--units requires --summary with --demo; the complete tool responses are always metric");
    await runDemo(process.argv.includes("--summary"), lang, scenario, units());
    return;
  }
  if (process.argv.includes("--summary")) throw new Error("--summary requires --demo");
  // stdout carries MCP messages only, but the Bluetooth library prints warnings with console.log.
  globalThis.console = new Console(process.stderr);
  const { transport, mock } = parseConnection(process.argv, process.env);
  const elm = new Elm327(transport);
  const server = buildServer(elm, mock, { units: units() });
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

/** For what a command has read; console then writes to stderr. */
const stdout = new Console(process.stdout);

/** Exit after everything written to stdout has been handed over. */
function exit(): void {
  process.stdout.write("", () => process.exit());
}

function connectionIsBle(): boolean {
  const index = process.argv.indexOf("--connection");
  const spec = index !== -1 ? process.argv[index + 1] : process.env.OBD2MCP_CONNECTION?.trim();
  return spec?.startsWith("ble:") ?? false;
}

function language(): "en" | "ja" {
  const index = process.argv.indexOf("--lang");
  if (index === -1) return "en";
  if (process.argv.indexOf("--lang", index + 1) !== -1) throw new Error("Specify --lang only once");
  const value = process.argv[index + 1];
  if (value !== "en" && value !== "ja") throw new Error("--lang requires en or ja");
  return value;
}

/** --units metric|imperial: the units of what is shown. Without it, OBD2MCP_UNITS decides. */
function units(): UnitSystem {
  const index = process.argv.indexOf("--units");
  if (index === -1) return unitSystem(process.env);
  if (process.argv.indexOf("--units", index + 1) !== -1) throw new Error("Specify --units only once");
  const value = process.argv[index + 1];
  if (value !== "metric" && value !== "imperial") throw new Error("--units requires metric or imperial");
  return value;
}

/** The value of an option that names a file or a folder. Undefined without the option. */
function named(option: string, example: string): string | undefined {
  const index = process.argv.indexOf(option);
  if (index === -1) return undefined;
  if (process.argv.includes(option, index + 1)) throw new Error(`Specify ${option} only once`);
  const path = process.argv[index + 1];
  if (!path || path.startsWith("--")) throw new Error(`${option} needs the name of ${example}`);
  return path;
}

/** --record <file>: a new file for what is sent and received. */
function recordingFile(): string | undefined {
  const path = named("--record", "a new file, for example --record my-car.txt");
  if (path === undefined) return undefined;
  if (existsSync(path)) throw new Error(`${path} is there already. Choose another name, so that no recording is lost.`);
  if (!existsSync(dirname(path))) throw new Error(`There is no folder ${dirname(path)} for the recording.`);
  return path;
}

/** Where --report keeps the report: --save <folder>, or the report folder of the settings. It is made when there is something to keep. */
function reportFolder(): string | undefined {
  const folder = named("--save", "a folder, for example --save car-reports") ?? reportDir(process.env);
  if (folder !== undefined && existsSync(folder) && !statSync(folder).isDirectory()) throw new Error(`${folder} is a file, not a folder for reports.`);
  return folder;
}

/** Run the check or read the report, with a recording if one is wanted. */
async function readFrom(target: CheckTarget, command: "--check" | "--report"): Promise<void> {
  const path = recordingFile();
  const recording = path === undefined ? undefined : new RecordingTransport(target, path, command);
  const used = recording ? { ...target, transport: recording } : target;
  let last: string | undefined;
  if (command === "--check") stdout.log(await runCheck(used));
  else last = await report(used);
  if (recording) {
    const problem = recording.end();
    if (problem) process.exitCode = 1;
    console.error(problem ? `The recording in ${path} is not complete: ${problem}` : `Recorded in ${path}. Read it before you share it, for example with a setup report.`);
  }
  if (last) console.error(last);
}

/** obd2-mcp --report: print the readable report, keep it if there is a folder, and say what to do with it. Returns what is to be said at the very end. */
async function report(target: CheckTarget): Promise<string | undefined> {
  const folder = reportFolder();
  const say = BELOW[language()];
  const { text, saved: [readable, data], codes = [], problem } = await readReport(target, language(), folder, step => console.error(`${step}…`), units());
  if (problem) process.exitCode = 1;
  if (text === undefined) return void console.error(`${say.nothing}\n${problem}\n${say.check}`);
  stdout.log(text);
  if (codes.length) console.error(say.codes(codes));
  if (problem) console.error(problem);
  if (folder && readable) console.error(say.kept(folder, readable, data));
  else if (folder && target.mock) console.error(say.simulated);
  console.error(readable ? say.attach : folder ? say.copy : `${say.copy} ${say.save}`);
  return target.mock ? undefined : say.unplug;
}

/** obd2-mcp --check or --report: use the given connection, or find the adapter, then read. */
async function readWithout(command: "--check" | "--report"): Promise<void> {
  recordingFile(); // a mistake in a name shows before the search for the adapter
  if (command === "--report") [language(), units(), reportFolder()];
  const doing = command === "--check" ? "Checking the adapter" : "Reading the car";
  const given = process.argv.includes("--connection") || (process.env.OBD2MCP_CONNECTION?.trim() ?? "") !== "";
  if (given) {
    const { transport, mock } = parseConnection(process.argv, process.env);
    const kind = transport.describe().split(":")[0];
    console.error(`${doing} (read-only; no VIN or chassis number, no clearing)…`);
    await readFrom({ transport, mock, kind, how: process.argv.includes("--connection") ? "--connection" : "OBD2MCP_CONNECTION" }, command);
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
    stdout.log(notFound(command, command === "--report" ? language() : "en", result.checked.find(r => r.status === "elm327_like")));
    process.exitCode = 1;
    return;
  }
  const env = { ...process.env, ...(found.baud ? { OBD2MCP_BAUD: String(found.baud) } : {}) };
  const { transport, mock } = parseConnection(["--connection", found.connection], env);
  console.error(`Found an adapter. ${doing} (read-only; no VIN or chassis number, no clearing)…`);
  await readFrom({ transport, mock, kind: found.connection.split(":")[0], how: "found automatically" }, command);
}

main().catch(err => {
  // A wrong option or a missing file is said in one sentence. The place in the program only helps when the program itself is wrong.
  const expected = err instanceof Error && err.constructor === Error;
  console.error("obd2-mcp failed to start:", expected ? err.message : err);
  process.exit(1);
});
