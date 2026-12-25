import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { ErrorCode, McpError, type ServerNotification, type ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { Elm327, NoDataError } from "./elm327.js";
import { carReader, SWITCHED } from "./readings.js";
import { PIDS, PID_BY_NAME, oxygenLayoutError, resolvePidName, unknownPidMessage } from "./pids.js";
import { NotShownError } from "./sensors.js";
import { discoverSupportedPids } from "./supported-pids.js";
import { listSerialPorts } from "./ports.js";
import { registerPrompts } from "./prompts.js";
import { registerResources, KEPT_REPORTS, type SessionRecord } from "./resources.js";
import { compareReports, parseSavedReport, MAX_SAVED_REPORT_CHARS } from "./compare.js";
import { formatTime, renderReport } from "./report-text.js";
import { loadReports, reportDir, saveReport } from "./history.js";
import {
  CAN_PROTOCOLS,
  calibrationIds,
  calibrationVerificationNumbers,
  ecuName,
  isNegative,
  protocolKind,
  protocolName,
  protocolNumber,
  reassembleByHeader,
  supportedInfoPids,
} from "./mode09.js";
import { SUPPORT_MIDS, supportedMids, isNegative06, describeMid, parseMonitorTests, MONITOR_GROUPS, type MonitorTest } from "./mode06.js";
import { VERSION } from "./version.js";
import { SERVER_INSTRUCTIONS, WIFI_FIRST, WITHOUT_INTERNET } from "./instructions.js";
import { IMPERIAL_INSTRUCTION, unitSystem, type UnitSystem } from "./units.js";
import { clearingHint, errorHint } from "./hints.js";
import { findAdapters, NOT_CHECKED, type FindAdapterResult, type ProbeResult } from "./discover.js";
import { parseConnection, sessionConnectionError } from "./connection.js";
import type { Transport } from "./transport.js";
import { readCarNumber } from "./vin.js";

/**
 * MCP tool annotations let clients decide how to present a tool, for example
 * whether to ask before running it. Every reader only queries the adapter;
 * clear_dtcs is the only tool that changes vehicle state.
 */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;
/**
 * What the app shows to the user before mode 04 is sent, and the name of the box to tick. No AI can translate it or add what is
 * missing, so it has to be in the user's language and say by itself what is lost. Both languages say the same, sentence by sentence.
 */
const CLEAR_APPROVAL = {
  en: {
    message:
      "Clear the trouble codes of the connected car? This cannot be undone, and it does not repair anything. The codes of all control modules that answer, such as engine and transmission, are cleared together; you cannot choose one code or one module. The record of the moment when the fault appeared (freeze frame) is erased too, and a workshop may need it. The car's self-tests (readiness monitors) start over. They usually finish after days or weeks of normal driving; until then, the car may fail an emissions inspection in some countries. Approve only when the car is safely parked and you understand this.",
    approve: "Approve clearing the trouble codes",
  },
  ja: {
    message:
      "接続中の車の故障コードを消しますか？消すと元に戻せず、消しても故障は直りません。応答する制御ユニット（エンジンや変速機など）のコードがまとめて消え、コード1つやユニット1つだけを選んで消すことはできません。故障したときの記録（フリーズフレーム）も消えますが、整備工場で必要になることがあります。車の自己診断（レディネスモニター）は最初からやり直しになります。ふつうは数日から数週間の走行で終わりますが、それまでは、国によっては排出ガス検査に通らないことがあります。車を安全な場所に停め、内容を理解した場合だけ承認してください。",
    approve: "故障コードの消去を承認する",
  },
} as const;
/** Reads only local operating-system information, never the adapter or vehicle. */
const LOCAL_READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** Replaceable pieces, so tests can run adapter discovery and switching without hardware. */
export interface ServerDeps {
  findAdapters?: (options: { wifi: boolean; ble?: boolean; inUse?: string }) => Promise<FindAdapterResult>;
  connect?: (connection: string, baud?: number) => { transport: Transport; mock: boolean };
  /** Waiting between watch_live_data samples; tests replace it to run instantly. */
  sleep?: (ms: number) => Promise<void>;
  /** Clock for watch_live_data timestamps and the time limits, in milliseconds. */
  now?: () => number;
  /** Report history folder; undefined reads OBD2MCP_REPORT_DIR, null turns history off. */
  reportDir?: string | null;
  /** Instead of REPORT_SECONDS (readings.ts). In a terminal nobody gives up, so obd2-mcp --report reads everything. */
  reportSeconds?: number;
  /** Display units; undefined reads OBD2MCP_UNITS. */
  units?: UnitSystem;
}

/**
 * Limits for watch_live_data: a short look at how values change while parked, not a driving logger.
 * maxCallSeconds covers the whole call, including the search for the vehicle: MCP clients commonly give up after 60 seconds.
 */
export const WATCH_LIMITS = { maxPids: 4, minSeconds: 5, maxSeconds: 30, minInterval: 1, maxInterval: 5, maxCallSeconds: 55 } as const;

/** MCP progress, so clients can show it and keep waiting during a long call. */
async function tellProgress({ _meta, sendNotification }: Pick<RequestHandlerExtra<ServerRequest, ServerNotification>, "_meta" | "sendNotification">, progress: number, total: number, message: string): Promise<void> {
  const progressToken = _meta?.progressToken;
  if (progressToken !== undefined) await sendNotification({ method: "notifications/progress", params: { progressToken, progress, total, message } }).catch(() => undefined);
}

/** Switching for use_adapter: the same parsing and validation as the OBD2MCP_CONNECTION setting. */
function defaultConnect(connection: string, baud?: number) {
  const env = { ...process.env, ...(baud !== undefined ? { OBD2MCP_BAUD: String(baud) } : {}) };
  return parseConnection(["--connection", connection], env);
}

export function buildServer(elm: Elm327, mock: boolean, deps: ServerDeps = {}): McpServer {
  // The active connection. use_adapter can replace it during a session, so
  // every tool reads it here instead of capturing the original values.
  const session = { elm, mock };
  // Optional history folder: earlier real-vehicle reports come back as reports 1, 2, … so they can be shown and compared.
  const historyDir = deps.reportDir === undefined ? reportDir(process.env) : deps.reportDir ?? undefined;
  const reports: SessionRecord["reports"] = [];
  let newestFile = "";
  // Remembered for the MCP resources (latest report, codes read this session); never sent anywhere.
  const record: SessionRecord = {
    latestReport: null,
    seenCodes: new Set(),
    /** Looks into the folder each time, because obd2-mcp --report can put a report there while this server is running. */
    get reports() {
      for (const { file, report } of historyDir ? loadReports(historyDir, KEPT_REPORTS, newestFile) : []) {
        const number = (reports.at(-1)?.number ?? 0) + 1;
        reports.push({ number, report: { ...report, session_report_number: number, loaded_from: file } });
        if (reports.length > KEPT_REPORTS) reports.shift();
        newestFile = file;
      }
      return reports;
    },
  };
  const remember = (codes: Array<string | null | undefined>) => { for (const code of codes) if (code) record.seenCodes.add(code); };
  const units = deps.units ?? unitSystem(process.env);
  const instructions = units === "imperial" ? `${SERVER_INSTRUCTIONS}\n${IMPERIAL_INSTRUCTION}` : SERVER_INSTRUCTIONS;
  const server = new McpServer({ name: "obd2-mcp", version: VERSION }, { instructions });
  // Closing the server also closes the adapter in use, which use_adapter may have changed.
  const close = server.close.bind(server);
  server.close = async () => {
    await close();
    await session.elm.close().catch(() => undefined);
  };

  // use_adapter can replace the connection while another call is still running (from another chat, or one the user
  // stopped). Such a call would mix the answers of two cars in one result, so it ends with an error instead.
  // clear_dtcs keeps to one connection by itself and says whether the codes were cleared.
  type Run = (...args: unknown[]) => Promise<unknown>;
  const register = server.registerTool.bind(server) as unknown as (name: string, config: unknown, run: Run) => ReturnType<McpServer["registerTool"]>;
  server.registerTool = ((name: string, config: unknown, run: Run) =>
    register(name, config, async (...args) => {
      const { elm } = session;
      const result = await run(...args);
      return session.elm === elm || name === "use_adapter" || name === "clear_dtcs" ? result : fail(new Error(SWITCHED));
    })) as unknown as McpServer["registerTool"];

  const { asText, wrap, fail, sensors, aboutAdapter, readDtcs, readPermanentDtcs, readOxygenSensors, readLiveData, readFreezeFrame, readReadiness, collectReport } =
    carReader(session, { remember, now: deps.now, reportSeconds: deps.reportSeconds });

  server.registerTool(
    "connection_status",
    {
      title: "Check adapter connection",
      description: "Report the OBD-II adapter connection, identity, and port voltage if available. Call it before the first reading: without a setting, the server starts with a simulated car (simulated: true). Adapter connectivity does not establish communication with a vehicle; vehicle_communication is not_checked.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const identity = await session.elm.at("ATI");
        const voltage = await session.elm.at("ATRV");
        if (!identity || /^(\?|ERROR|NO DATA|STOPPED|UNABLE TO CONNECT)$/i.test(identity)) {
          throw new Error(`Invalid adapter identity: ${identity || "(empty)"}`);
        }
        const voltageValid = /^\d+(?:\.\d+)?\s*V$/i.test(voltage);
        const saved = record.reports.filter(({ report }) => "loaded_from" in report);
        return wrap({
          connected: true,
          adapter: identity,
          ...aboutAdapter(identity),
          vehicle_communication: "not_checked",
          battery_voltage: voltageValid ? voltage : null,
          ...(!voltageValid ? { battery_voltage_note: "Voltage unavailable or unsupported by this adapter." } : {}),
          ...(saved.length ? { saved_reports: `Reports of a real car from earlier: ${saved.length}, the latest from ${formatTime(saved.at(-1)!.report.started_at) ?? "an unknown time"}. If the user asks about those readings, call format_diagnostic_report. That needs no connection.` } : {}),
        });
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "reconnect",
    {
      title: "Reconnect to the adapter",
      description: "Reconnect to the current adapter after it stopped answering (a timeout, an adapter unplugged and plugged back in, or a dropped Bluetooth or WiFi link), without restarting the server or Claude Desktop. Closes the connection, opens it again and initializes the adapter as at start-up; nothing is sent to the vehicle. Call it once when a read fails because the adapter stopped answering, then retry the read; ask the user to restart only if this fails.",
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async () => {
      const { elm } = session;
      try {
        const identity = await elm.reconnect();
        sensors.forget(); // it can be another car
        return wrap({
          reconnected: true,
          connection: session.elm.describe(),
          adapter: identity || null,
          vehicle_communication: "not_checked",
          note: "The adapter answers again. Retry the read; if the car does not answer, check that the ignition is on.",
        });
      } catch (err) {
        await elm.close().catch(() => undefined); // not session.elm: use_adapter may have replaced it meanwhile
        return fail(err);
      }
    }
  );

  server.registerTool(
    "list_serial_ports",
    {
      title: "Find adapter serial ports",
      description:
        "List all serial ports this computer reports, to find the connection value for a USB or paired Bluetooth ELM327 adapter (for example serial:COM3) when find_adapter finds nothing. Does not open any port or contact a vehicle, and works in mock mode. WiFi adapters are not listed. To connect to a listed port, ask the user, then call use_adapter with its connection value.",
      inputSchema: {},
      annotations: LOCAL_READ_ONLY,
    },
    async () => {
      try {
        const ports = await listSerialPorts();
        const payload = {
          ports,
          count: ports.length,
          current_connection: session.elm.describe(),
          note:
            ports.length === 0
              ? "No serial ports found. Plug in a USB adapter or pair a Bluetooth adapter in the operating system first. WiFi adapters use tcp:<host>:<port>."
              : "A listed port is not necessarily an OBD-II adapter. To identify it, unplug or unpair the adapter and list again. Then ask the user and call use_adapter with its connection value.",
        };
        return { content: [asText(payload)] };
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "find_adapter",
    {
      title: "Find my OBD-II adapter",
      description:
        `Find a USB, Bluetooth or WiFi ELM327 adapter automatically, so the user does not need to know a port name. Only ports that look like an adapter (a known USB-serial chip, or a Bluetooth serial port) are opened, briefly, to send the adapter's identification command (ATZ); nothing is sent to the vehicle. Takes a few seconds per port. A Bluetooth adapter must be paired in the operating system first, and the adapter must be plugged into the car with the ignition on. ${WIFI_FIRST} Once they have joined it, call this with include_wifi true to also try the usual factory addresses; if it is not found, use use_adapter with the address in its manual. For an adapter that is Bluetooth LE only (often sold for iPhone; experimental, and not possible in the Claude Desktop extension), call this with include_ble true: it scans for nearby Bluetooth LE devices and contacts only those named like an adapter; it must not be paired, and it needs an extra package, which notes or the error explain when it is missing. If an adapter is found, ask the user before calling use_adapter with its connection value.`,
      inputSchema: {
        include_wifi: z.boolean().optional().describe("Also try the usual WiFi adapter addresses (192.168.0.10:35000, 192.168.0.74:23). Only after the user has joined the adapter's WiFi network."),
        include_ble: z.boolean().optional().describe("Also scan for Bluetooth LE-only adapters nearby (experimental, needs the optional Bluetooth package). Only when the user has such an adapter or nothing else was found."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ include_wifi, include_ble }) => {
      try {
        const wifi = include_wifi === true;
        const ble = include_ble === true;
        const result = await (deps.findAdapters ?? (options => findAdapters(options)))({ wifi, ...(ble ? { ble } : {}), ...(!session.mock && session.elm.inUse ? { inUse: session.elm.describe() } : {}) });
        const inUse = result.found.find(r => r.status === "in_use");
        const first = result.found.find(r => r.status === "elm327_found");
        const like = result.checked.find(r => r.status === "elm327_like");
        const connect = (r: ProbeResult) => `call use_adapter with connection ${r.connection}${r.baud && r.baud !== 38400 ? ` and baud ${r.baud}` : ""}.`;
        const failed = result.notes ? "A part of the search failed; notes gives the reason and what to do. " : "";
        const bleStep = ble ? " A Bluetooth LE-only adapter must not be paired: keep it close to the computer and disconnect it from any phone app. If skipped lists a Bluetooth LE device the user recognizes as the adapter, ask the user, then try it with use_adapter." : "";
        const lateStep = result.skipped.some(s => s.description?.endsWith(NOT_CHECKED)) ? " The search ran out of time: an entry marked not checked in skipped may be the adapter, so ask the user, then try it with use_adapter." : "";
        const next_step = inUse
          ? `This session already uses ${inUse.connection}, so it was not checked again. If it stopped answering, call reconnect.${first ? ` To use ${first.connection} instead, ask the user, then call use_adapter.` : ""}`
          : first
            ? `Found ${result.found.length} adapter(s). Ask the user, then ${connect(first)}`
            : result.checked.length > 0
              ? `${failed}${like ? `${like.connection} answers like an ELM327 adapter, but under a name that is not known (adapter in checked). Ask the user whether it is theirs; if so, ${connect(like)} Otherwise no` : "No"} adapter answered. Check that it is plugged into the car, the ignition is ON, and (for ${ble ? "classic " : ""}Bluetooth) that it is paired and nearby${wifi ? "; for WiFi, that this computer is on the adapter's network and the address is in its manual" : ""}; then try again.${lateStep}${bleStep}`
              : `${failed}No port looks like an OBD-II adapter. Plug in the USB adapter, or pair the Bluetooth adapter in the operating system settings, then try again. ${WIFI_FIRST} ${WITHOUT_INTERNET} Once they have joined it, call find_adapter with include_wifi true.${bleStep || " A Bluetooth LE-only adapter (often sold for iPhone) never appears as a port on a computer: call find_adapter with include_ble true (experimental; needs an extra package, which the Claude Desktop extension cannot use; see docs/adapters.md)."}`;
        const payload = { ...result, current_connection: session.elm.describe(), next_step };
        return { content: [asText(payload)] };
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "use_adapter",
    {
      title: "Connect to my adapter",
      description:
        "Switch this session to a real adapter, or back to mock, without editing settings or restarting. Use the connection value from find_adapter (serial:... or ble:...) or a WiFi address (tcp:192.168.0.10:35000). The adapter is checked first; if it does not answer, the current connection is kept. Only the adapter is contacted, not the vehicle. The change lasts until the server restarts; to keep it, the user sets Adapter connection in the settings of the Claude Desktop extension or the Claude Code plugin (without them, OBD2MCP_CONNECTION). Clearing codes on a real vehicle stays disabled unless the user has enabled it. Ask the user before switching.",
      inputSchema: {
        connection: z.string().min(1).max(300).describe("serial:<port>, tcp:<host>:<port>, ble:<id>, or mock"),
        baud: z.number().int().positive().max(4000000).optional().describe("Serial baud rate, only if find_adapter reported one other than 38400"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ connection, baud }) => {
      const spec = connection.trim();
      const notAllowed = sessionConnectionError(spec);
      if (notAllowed) return fail(new Error(`Not switched: ${notAllowed}. The previous connection is still in use.`));
      let next: { transport: Transport; mock: boolean };
      try {
        next = (deps.connect ?? defaultConnect)(spec, baud);
      } catch (err) {
        return fail(err);
      }
      const candidate = new Elm327(next.transport);
      // The same port cannot be open twice (Windows refuses it): close the
      // current connection first when switching to the same adapter again.
      if (candidate.describe() === session.elm.describe()) await session.elm.close().catch(() => undefined);
      let identity: string;
      try {
        identity = await candidate.init();
      } catch (err) {
        await candidate.close().catch(() => undefined);
        const error = String(err instanceof Error ? err.message : err);
        const hint = errorHint(error, candidate.describe());
        const payload = { error, ...(hint ? { hint } : {}), connected: false, current_connection: session.elm.describe(), note: "The previous connection is still in use." };
        return { content: [asText(payload)], isError: true };
      }
      const previous = session.elm;
      session.elm = candidate;
      session.mock = next.mock;
      if (previous.describe() !== candidate.describe()) record.seenCodes.clear();
      await previous.retire().catch(() => undefined);
      return wrap({
        connected: true,
        connection: candidate.describe(),
        adapter: identity || null,
        ...aboutAdapter(identity),
        vehicle_communication: "not_checked",
        note: next.mock
          ? "Switched back to the simulated vehicle."
          : `This session now reads the real adapter until the server restarts. To keep it, set Adapter connection to ${spec}${baud ? ` and Serial baud rate to ${baud}` : ""} in the settings of the Claude Desktop extension or the Claude Code plugin (/plugin, Installed, OBD-II Car Diagnostics, Configure); without them, set OBD2MCP_CONNECTION${baud ? " and OBD2MCP_BAUD" : ""}. Read-only by default: clearing codes stays disabled unless the user has enabled it.`,
      });
    }
  );

  server.registerTool(
    "read_dtcs",
    {
      title: "Read trouble codes",
      description: "Read diagnostic trouble codes: stored (confirmed) DTCs, pending DTCs, MIL (check-engine light) state, and DTC count. A null code list means the adapter returned no data, not that there are no codes. If the car counts more stored codes than it sends, stored_dtcs is null too, and stored_dtcs_incomplete holds the ones it sent: never present them as all codes. code_info tells, for each code, its system, whether SAE or the manufacturer defines its meaning and, where known, the area its range covers; do not state the meaning of a manufacturer-defined code from memory. For a warning light, read_diagnostic_report returns this together with the freeze frame, live data and readiness.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    readDtcs
  );

  server.registerTool(
    "read_permanent_dtcs",
    {
      title: "Read permanent trouble codes",
      description:
        "Read permanent DTCs (Mode 0A): codes the engine computer keeps after codes are cleared with a scan tool or the battery is disconnected, until its own monitor confirms the fault is gone. Useful to check whether codes were cleared recently, for example before buying a used car (a question for the seller, not proof). After a repair, a code that is still there means that the fix is not confirmed yet, not that it failed. Many vehicles built before about 2010 do not support it: permanent_dtcs is null when the vehicle gives no answer or reports the request unsupported, which is not a confirmed empty list. Read-only; it never clears anything.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    readPermanentDtcs
  );

  server.registerTool(
    "read_supported_pids",
    {
      title: "Discover supported live sensors",
      description: "Discover advertised Mode 01 support for this server's live sensors (Mode 01 support queries 0100 onwards, only as far as the car advertises). Returns supported_sensor_names for a later read_live_data or read_diagnostic_report call, plus not_advertised_sensor_names, unknown_sensor_names (support unknown is not unsupported) and, on some cars, other_module_sensor_names (offered by another control module than the engine's, for example of a hybrid battery; pass them, too). Partial failures retain earlier results. Support does not guarantee a reading. If no names are supported, do not pass an empty pids array expecting no reads: it selects the defaults. No request for the VIN or chassis number, and no code clearing.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const result = await discoverSupportedPids(session.elm);
      // Discovery stops at the first range that fails, so an error in the first one means that nothing was read:
      // name the cause at the top, as other tools do.
      const error = result.blocks[0].error;
      const hint = error && errorHint(error, session.elm.describe());
      return { ...wrap({ ...(error ? { error } : {}), ...(hint ? { hint } : {}), ...result }), ...(!result.complete ? { isError: true } : {}) };
    }
  );

  server.registerTool(
    "read_live_data",
    {
      title: "Read live sensor data",
      description: `Read live sensor values (mode 01 PIDs). Omit "pids" for a sensible default set; before choosing names, call read_supported_pids and pass only supported ones. odometer (newer cars only) is the distance recorded by the engine computer: a large difference from the dashboard is a question to ask, not proof of tampering, because modules can be replaced. hybrid_battery_remaining is defined differently by each manufacturer (often a charge level): do not present it as battery health. Available names: ${PIDS.map(p => p.name).join(", ")}.`,
      inputSchema: { pids: z.array(z.string()).optional().describe("PID names to read; omit for the default set") },
      annotations: READ_ONLY,
    },
    args => readLiveData(args)
  );

  server.registerTool(
    "watch_live_data",
    {
      title: "Watch live sensor data over time",
      description: `Read up to ${WATCH_LIMITS.maxPids} live sensors repeatedly for ${WATCH_LIMITS.minSeconds}-${WATCH_LIMITS.maxSeconds} seconds while the vehicle is parked, to see how values change: for example coolant temperature while the engine warms up, idle rpm stability, or fuel trims. Returns timestamped samples and, per sensor, min, max, first, last and the number of failed reads. Use read_supported_pids first and pass only supported names; the names are those of read_live_data. Read-only; it is not a driving logger.`,
      inputSchema: {
        pids: z.array(z.string()).min(1).max(WATCH_LIMITS.maxPids).describe(`1 to ${WATCH_LIMITS.maxPids} PID names to watch`),
        seconds: z.number().int().min(WATCH_LIMITS.minSeconds).max(WATCH_LIMITS.maxSeconds).optional().describe(`How long to watch, ${WATCH_LIMITS.minSeconds}-${WATCH_LIMITS.maxSeconds} seconds (default 20)`),
        interval_seconds: z.number().int().min(WATCH_LIMITS.minInterval).max(WATCH_LIMITS.maxInterval).optional().describe(`Seconds between samples, ${WATCH_LIMITS.minInterval}-${WATCH_LIMITS.maxInterval} (default 2)`),
      },
      annotations: READ_ONLY,
    },
    async ({ pids, seconds = 20, interval_seconds = 2 }, extra) => {
      const resolved = pids.map(p => ({ input: p, result: resolvePidName(p) }));
      const unknown = resolved.filter(r => !("name" in r.result));
      if (unknown.length > 0) {
        return fail(new Error(unknown.map(r => unknownPidMessage(r.input, "suggestions" in r.result ? r.result.suggestions : [])).join(" ")));
      }
      const names = [...new Set(resolved.map(r => ("name" in r.result ? r.result.name : r.input)))];
      const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
      const now = deps.now ?? (() => Date.now());
      const called = now();
      await session.elm.findCar();
      // A sensor whose PID depends on the oxygen sensor numbering is watched only when the vehicle confirms it.
      if (names.some(name => PID_BY_NAME.get(name)!.layout)) {
        const answered = (await readOxygenSensors())?.pid ?? null;
        const refused = names.map(name => oxygenLayoutError(PID_BY_NAME.get(name)!, answered)).filter((e): e is string => e !== null);
        if (refused.length > 0) return fail(new Error(refused.join(" ")));
      }
      const count = Math.floor(seconds / interval_seconds) + 1;
      let started = now();
      const samples: Array<{ t: number; values: Record<string, number | null> }> = [];
      const errors: Record<string, number> = Object.fromEntries(names.map(name => [name, 0]));
      const unusable: Record<string, string> = {};
      const sources: Record<string, Set<string>> = {};
      let stopped: string | undefined;
      for (let i = 0; i < count && !stopped && !extra.signal.aborted; i++) {
        const wait = started + i * interval_seconds * 1000 - now();
        if (i > 0 && now() + Math.max(wait, 0) - called > WATCH_LIMITS.maxCallSeconds * 1000) {
          stopped = `One call may take ${WATCH_LIMITS.maxCallSeconds} seconds, which was not enough for all samples.`;
          break;
        }
        if (wait > 0) await sleep(wait);
        const values: Record<string, number | null> = {};
        const t = round((now() - started) / 1000);
        for (const name of names) {
          const def = PID_BY_NAME.get(name)!;
          try {
            const { value, module } = await sensors.read(def);
            if (module) (sources[name] ??= new Set()).add(module);
            values[name] = value;
          } catch (err) {
            values[name] = null;
            errors[name]++;
            if (!(err instanceof NoDataError)) {
              const reason = String(err instanceof Error ? err.message : err);
              // An answer that cannot be used, for example because two control modules answer, costs only its own value.
              // A lost connection will not recover by asking again; stop and return what was read.
              if (!(err instanceof NotShownError) && !/^(?:Incomplete|Ambiguous|Unexpected|Invalid)\b/.test(reason)) {
                stopped = reason;
                break;
              }
              unusable[name] = reason;
            }
          }
          // The first request after connecting can include the search for the vehicle: count the time from its answer.
          if (i === 0 && name === names[0] && now() - started > interval_seconds * 1000) started = now();
        }
        samples.push({ t, values });
        await tellProgress(extra, samples.length, count, `Sample ${samples.length} of ${count}`);
      }
      const summary: Record<string, { unit: string; min: number | null; max: number | null; first: number | null; last: number | null; readings: number; failed: number; module?: string; error?: string }> = {};
      for (const name of names) {
        const series = samples.map(s => s.values[name]).filter((v): v is number => typeof v === "number");
        summary[name] = {
          unit: PID_BY_NAME.get(name)!.unit,
          min: series.length ? Math.min(...series) : null,
          max: series.length ? Math.max(...series) : null,
          first: series.length ? series[0] : null,
          last: series.length ? series[series.length - 1] : null,
          readings: series.length,
          failed: errors[name],
          ...(sources[name] ? { module: [...sources[name]].join(", ") } : {}),
          ...(unusable[name] ? { error: unusable[name] } : {}),
        };
      }
      const problem = stopped ?? Object.values(unusable)[0];
      const hint = problem && errorHint(problem, session.elm.describe());
      return wrap({
        interval_seconds,
        samples,
        summary,
        ...(stopped ? { stopped_early: stopped } : {}),
        ...(hint ? { hint } : {}),
        note: "Values are read one sensor at a time, so each sample spans a short moment. null means no data for that read. Read only while parked.",
      });
    }
  );

  server.registerTool(
    "read_freeze_frame",
    {
      title: "Read freeze frame",
      description: "Read the freeze frame (frame 0): the DTC that froze it plus engine conditions captured at the moment the fault set. A condition with an error could not be read: say so, and read again. One that is missing: the car gave no data for it. Keep these values separate from live readings. Read this BEFORE clearing codes — clearing erases it.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => readFreezeFrame()
  );

  server.registerTool(
    "read_readiness",
    {
      title: "Read readiness monitors",
      description: "Read readiness monitors (emissions self-tests): which ones this vehicle supports and whether each has completed. Useful before an emissions inspection, after a repair or for a used car; it does not determine whether the vehicle will pass. Monitors reported as not_supported do not apply to the vehicle. Diesel engines have their own set, except those from before about 2007; engine_type is null when the vehicle does not show whether it has such an engine or a petrol one. Clearing codes or disconnecting the battery resets monitors; they complete again after enough driving, and some vehicles normally leave one (often EVAP) incomplete. this_drive_cycle shows the same monitors for the current drive only (not_enabled: conditions not met yet). obd_standard and fuel_type are what the vehicle reports about itself, not a check of which rules apply to it. fuel_system_status is closed or open loop right now (system_2 is null on the many vehicles with one fuel system): open loop is normal on a cold engine, under heavy load and during deceleration, and fuel trims and oxygen sensor readings mean little until the system is in closed loop. oxygen_sensors lists the sensors that are fitted, not whether they work (sensor 1 is before the catalyst, sensor 2 after it; B2 is a second cylinder bank). Any other null means that the vehicle did not answer; a null name, that the reported code is not in the published table.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    readReadiness
  );

  server.registerTool(
    "read_diagnostic_report",
    {
      title: "Collect diagnostic evidence report",
      description: "Collect stored, pending and permanent codes, freeze frame, live data and readiness in one timestamped report, for a general check, a warning light or a workshop. pids selects other live sensors (the names of read_live_data). Without pids, the default sensors are read and, for certain codes, the few that belong to them: evaporative system, misfire, lean or rich mixture, catalyst efficiency, coolant warm-up or thermostat, mass air flow sensor, oxygen sensor, exhaust gas recirculation (EGR), fuel pressure, throttle or accelerator pedal position, and intake air temperature codes. added_for_codes then says which were added, which the car did not answer and what one reading cannot show; pass that on. The VIN or chassis number is not read and codes are not cleared. The result contains observations, not a diagnosis. Do not state the meaning of a manufacturer-defined code (see code_info) from memory. Permanent codes, or several incomplete monitors, without stored codes can mean that codes were cleared recently: a question to ask, not proof. After a repair, a permanent code that is still there means that the fix is not confirmed yet, not that it failed. Each report gets a session_report_number, so that compare_diagnostic_reports can compare it with another one, for example after a test drive or a repair. If the user has set a report history folder, reports of a real vehicle are also saved there, and the latest come back after a restart (marked loaded_from).",
      inputSchema: { pids: z.array(z.string()).optional().describe("Live PID names to read; omit or pass an empty list for the default set") },
      annotations: READ_ONLY,
    },
    async ({ pids }, extra) => {
      const collected = await collectReport({ pids, signal: extra.signal, progress: (part, parts, _, message) => tellProgress(extra, part, parts, message) });
      if ("failure" in collected) return collected.failure;
      const number = (record.reports.at(-1)?.number ?? 0) + 1;
      const report = { schema_version: 1, session_report_number: number, ...collected.report };
      if (historyDir && !collected.report.simulated) { // not session.mock: use_adapter can have changed it since the last reading
        const saved = saveReport(historyDir, report);
        Object.assign(report, "file" in saved ? { saved_as: saved.file } : { history_error: saved.error });
        if ("file" in saved) newestFile = saved.file;
      }
      record.latestReport = report;
      record.reports.push({ number, report });
      if (record.reports.length > KEPT_REPORTS) record.reports.shift();
      return {
        content: [asText(report)],
        structuredContent: report,
      };
    }
  );

  server.registerTool(
    "compare_diagnostic_reports",
    {
      title: "Compare two diagnostic reports",
      description: `Compare two read_diagnostic_report results to see what changed: before and after a test drive, a repair, or some days of driving. Collect the current report first, with read_diagnostic_report. Reports new and gone stored and pending codes, the warning light, the freeze frame code, readiness monitors that completed or were reset, and live values side by side, with neutral observations (for example signs that codes were cleared in between). Does not contact the adapter or the vehicle. By default compares the two most recent reports; earlier and later select session_report_number values (the last ${KEPT_REPORTS} are kept). If the user has set a report history folder, reports of earlier days are among them (marked loaded_from); the result shows when both were collected, so select another one if it is not the day the user means. Otherwise pass the JSON of a saved report (from obd2://report/latest, obd2://reports/{number} or a read_diagnostic_report result) as earlier_report_json; the later report is then the latest unless later is given. Sections that failed are reported as unknown, never as a change. Present the observations as evidence and questions, not as a diagnosis.`,
      inputSchema: {
        earlier: z.number().int().min(1).optional().describe("session_report_number of the earlier report; default: the one before the later report"),
        later: z.number().int().min(1).optional().describe("session_report_number of the later report; default: the most recent"),
        earlier_report_json: z.string().min(2).max(MAX_SAVED_REPORT_CHARS).optional().describe("A report saved in an earlier session, as JSON; use instead of earlier"),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ earlier, later, earlier_report_json }) => {
      const kept = record.reports.map(r => r.number);
      const available = kept.length ? `Reports kept in this session: ${kept.join(", ")}.` : "No report has been collected in this session yet.";
      const find = (n: number) => record.reports.find(r => r.number === n);
      if (earlier_report_json !== undefined && earlier !== undefined) {
        return fail(new Error("Pass either earlier or earlier_report_json, not both."));
      }
      const laterEntry = later !== undefined ? find(later) : record.reports.at(-1);
      if (!laterEntry) {
        return fail(new Error(later !== undefined
          ? `Report ${later} is not available. ${available}`
          : "No report has been collected in this session yet. Call read_diagnostic_report first."));
      }
      let earlierInput: { report: Record<string, unknown>; number?: number };
      if (earlier_report_json !== undefined) {
        const saved = parseSavedReport(earlier_report_json);
        if ("error" in saved) return fail(new Error(saved.error));
        earlierInput = { report: saved.report };
      } else {
        const earlierEntry = earlier !== undefined
          ? find(earlier)
          : [...record.reports].reverse().find(r => r.number < laterEntry.number);
        if (!earlierEntry) {
          return fail(new Error(earlier !== undefined
            ? `Report ${earlier} is not available. ${available}`
            : `Only one report to compare. Collect another with read_diagnostic_report (for example after a test drive), or pass a saved report as earlier_report_json. ${available}`));
        }
        if (earlierEntry.number === laterEntry.number) return fail(new Error("earlier and later are the same report."));
        earlierInput = earlierEntry;
      }
      const result = compareReports(earlierInput, laterEntry);
      return { content: [asText(result)] };
    }
  );

  server.registerTool(
    "format_diagnostic_report",
    {
      title: "Format a diagnostic report to share",
      description: `Turn a diagnostic report into readable Markdown, in English or Japanese, for the user to read, save, print or send to a workshop: warning light, stored, pending and permanent codes, the freeze frame kept apart from live data, and readiness monitors, with unavailable values and errors shown as such. The report is one of this session, or one saved earlier in the report history folder, also by obd2-mcp --report without an AI app. No VIN or chassis number and no adapter port or address. Does not contact the vehicle. Show the text to the user as it is; add symptoms or questions outside it, not inside. Defaults to the latest report; report_number selects another (the last ${KEPT_REPORTS} are kept).`,
      inputSchema: {
        report_number: z.number().int().min(1).optional().describe("session_report_number; default: the latest report"),
        language: z.enum(["en", "ja"]).optional().describe("en (default) or ja"),
        units: z.enum(["metric", "imperial"]).optional().describe("metric or imperial (US units); default: the user's setting"),
      },
      annotations: LOCAL_READ_ONLY,
    },
    async ({ report_number, language, units: requested }) => {
      const entry = report_number !== undefined ? record.reports.find(r => r.number === report_number) : record.reports.at(-1);
      if (!entry) {
        const kept = record.reports.map(r => r.number);
        return fail(new Error(kept.length
          ? `Report ${report_number} is not available. Reports kept in this session: ${kept.join(", ")}.`
          : "No report has been collected in this session yet. Call read_diagnostic_report first."));
      }
      return { content: [{ type: "text" as const, text: renderReport(entry.report, language ?? "en", requested ?? units) }] };
    }
  );

  server.registerTool(
    "read_battery_voltage",
    {
      title: "Read battery voltage at the OBD-II port",
      description: "Read the voltage at the OBD-II port as measured by the adapter itself (ELM327 command ATRV), to check the 12 V battery and charging. This asks the adapter, not the car's control modules, so it also works with the ignition off. One reading is not a battery test: present it with the guide in the result, say whether the engine was running, and do not call a battery bad from it alone.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const answer = (await session.elm.at("ATRV")).trim();
        const match = /^(\d{1,2}(?:\.\d{1,2})?)\s*V$/i.exec(answer);
        if (!match) throw new Error(`Unexpected answer to ATRV: ${answer || "(empty)"}`);
        return wrap({
          voltage: Number(match[1]),
          unit: "V",
          measured_by: "adapter",
          note: "Measured by the adapter at the OBD-II port; inexpensive adapters can be off by a few tenths of a volt, so compare readings taken with the same adapter. Rough guide for a 12 V lead-acid battery: with the engine off after the car has rested for an hour or more, about 12.6 V or more is charged, about 12.4 V partly charged, and 12.2 V or less low. With the engine running, about 13.5 to 14.8 V usually means the alternator is charging; cars with smart charging can read lower or higher. A voltage reading is not a load test; a workshop can test the battery properly.",
        });
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "read_vin",
    {
      title: "Read VIN or chassis number",
      description: "Read the Vehicle Identification Number (VIN) from the ECU (mode 09 PID 02), or the shorter chassis number (車台番号) that cars sold in Japan usually have instead. Both identify the vehicle: call this only when the user needs it, and remind them to remove it before sharing results. `decoded` adds what the VIN's own characters say, worked out offline with no lookup: region, country of the manufacturer identifier, manufacturer for common identifiers (else null), model-year candidates and the check digit. Outside North America and China a check-digit mismatch or a missing year is normal. With a chassis number, vin is null, chassis_number holds it, and type_code the part before its hyphen, usually the type code (型式).",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        await session.elm.findCar();
        return wrap(await readCarNumber(session.elm));
      } catch (err) {
        return fail(err);
      }
    }
  );

  /**
   * The protocol number (ATDPN); the adapter finds the vehicle's protocol on the first request. Some adapters never tell
   * it. The headers of the answer to that request then show at least the kind of protocol.
   */
  const findProtocol = async (send: (cmd: string) => Promise<string[]>) => {
    let protocol = protocolNumber(await send("ATDPN"));
    if (!protocol) {
      let answer: string[] = [];
      try {
        answer = await send("0100");
      } catch (err) {
        if (!(err instanceof NoDataError)) throw err;
      }
      protocol = protocolNumber(await send("ATDPN")) ?? protocolKind(answer);
    }
    return protocol;
  };

  server.registerTool(
    "read_ecu_info",
    {
      title: "Read control module information",
      description: "List the control modules (ECUs) that answer OBD-II requests, with each module's name, calibration IDs (the software version) and calibration verification numbers (a checksum of that software), from mode 09 PIDs 0A, 04 and 06. Read-only; does not read the VIN or chassis number. Useful when a workshop asks for software versions, for example to check whether a software update or recall applies. Modules are told apart by their CAN address (7E8 is usually the engine), so this works on CAN vehicles (most cars from 2008 on); older protocols are reported as not supported. Do not conclude that a module was modified or tuned, or needs an update, from these numbers: only the manufacturer's reference values can show that.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const result = await session.elm.withHeaders(async send => {
          const protocol = await findProtocol(send);
          if (!protocol) {
            return { supported: false, modules: [], note: "The adapter has not found the vehicle's protocol, so module information could not be read. Check that the ignition is on, then try read_dtcs." };
          }
          const can = CAN_PROTOCOLS[protocol];
          if (!can) {
            return { supported: false, protocol: protocolName(protocol), modules: [], note: "Module information is read only on CAN vehicles (most cars from 2008 on). This vehicle uses an older protocol, so it is reported as not supported rather than guessed." };
          }
          let support: Map<string, number[] | Error>;
          try {
            support = reassembleByHeader(await send("0900"), can.headerHexDigits);
          } catch (err) {
            if (err instanceof NoDataError) {
              return { supported: false, protocol: can.name, modules: [], note: "No module answered the request for supported vehicle information (mode 09 PID 00)." };
            }
            throw err;
          }
          type Module = { address: string; supports: Set<number>; info: Record<string, unknown>; not_supported: string[]; errors: Record<string, string> };
          const modules = new Map<string, Module>();
          for (const [address, payload] of [...support].sort(([a], [b]) => a.localeCompare(b))) {
            const module: Module = { address, supports: new Set(), info: {}, not_supported: [], errors: {} };
            if (payload instanceof Error) module.errors.supported_information = payload.message;
            else if (!isNegative(payload)) {
              try {
                module.supports = supportedInfoPids(payload);
              } catch (err) {
                module.errors.supported_information = err instanceof Error ? err.message : String(err);
              }
            }
            modules.set(address, module);
          }
          const fields = [
            { pid: 0x0a, cmd: "090A", field: "name", parse: ecuName },
            { pid: 0x04, cmd: "0904", field: "calibration_ids", parse: calibrationIds },
            { pid: 0x06, cmd: "0906", field: "calibration_verification_numbers", parse: calibrationVerificationNumbers },
          ] as const;
          for (const { pid, cmd, field, parse } of fields) {
            const asked = [...modules.values()].filter(m => m.supports.has(pid));
            for (const m of modules.values()) if (!m.supports.has(pid) && !m.errors.supported_information) m.not_supported.push(field);
            if (asked.length === 0) continue;
            let answers: Map<string, number[] | Error>;
            try {
              answers = reassembleByHeader(await send(cmd), can.headerHexDigits);
            } catch (err) {
              const message = err instanceof NoDataError ? "advertised this information but did not answer" : (err instanceof Error ? err.message : String(err));
              for (const m of asked) m.errors[field] = message;
              continue;
            }
            for (const m of asked) {
              const payload = answers.get(m.address);
              if (!payload) m.errors[field] = "advertised this information but did not answer";
              else if (payload instanceof Error) m.errors[field] = payload.message;
              else if (isNegative(payload)) m.not_supported.push(field);
              else {
                try {
                  m.info[field] = parse(payload);
                } catch (err) {
                  m.errors[field] = err instanceof Error ? err.message : String(err);
                }
              }
            }
          }
          return {
            supported: true,
            protocol: can.name,
            modules: [...modules.values()].map(m => ({
              address: m.address,
              ...m.info,
              ...(m.not_supported.length ? { not_supported: m.not_supported } : {}),
              ...(Object.keys(m.errors).length ? { errors: m.errors } : {}),
            })),
            note: "Calibration IDs name the software version in each module; a workshop can check them against the manufacturer's software updates. Calibration verification numbers are checksums of that software: only the manufacturer's reference values can tell whether it was changed, so do not conclude from them that a module was modified or tuned. Fields a module did not advertise are listed as not_supported.",
          };
        });
        return wrap(result);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "read_monitor_tests",
    {
      title: "Read monitor test results (Mode 06)",
      description: "Read the results of the car's own emissions self-tests (Mode 06): for each test the measured value with the minimum and maximum the car accepts, and pass, fail or not_run (all zero, usually not run since codes were cleared). A failing or borderline test can show a problem before a trouble code is set, or confirm a repair. Also returns misfire counts per cylinder when the car reports them (an average of the last 10 drives and this or the last drive), which helps locate a misfiring cylinder. monitor limits the read to one system (for example misfire or catalyst); the default reads every advertised test, one request per monitor. Tests from 80 up are manufacturer-defined: their meaning and unit are in the manufacturer's information, so give their pass or fail but do not guess what they measure. Read-only; CAN vehicles only (most cars from 2008 on). Not a diagnosis.",
      inputSchema: {
        monitor: z.enum(["all", ...MONITOR_GROUPS]).optional().describe("Only this system's tests. Default all."),
      },
      annotations: READ_ONLY,
    },
    async ({ monitor }) => {
      try {
        const result = await session.elm.withHeaders(async send => {
          const protocol = await findProtocol(send);
          if (!protocol) {
            return { supported: false, modules: [], note: "The adapter has not found the vehicle's protocol, so monitor tests could not be read. Check that the ignition is on, then try read_dtcs." };
          }
          const can = CAN_PROTOCOLS[protocol];
          if (!can) {
            return { supported: false, protocol: protocolName(protocol), modules: [], note: "Monitor test results are read only on CAN vehicles (most cars from 2008 on), where their layout is standard. This vehicle uses an older protocol, so they are reported as not supported rather than guessed." };
          }
          type Module = { address: string; mids: Set<number>; tests: MonitorTest[]; errors: Record<string, string> };
          const modules = new Map<string, Module>();
          const module = (address: string) => {
            if (!modules.has(address)) modules.set(address, { address, mids: new Set(), tests: [], errors: {} });
            return modules.get(address)!;
          };
          const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
          // Support ranges: every module answers 0600; later ranges only where a module advertised them.
          for (const base of SUPPORT_MIDS) {
            const asked = base === 0 ? null : [...modules.values()].filter(m => m.mids.has(base));
            if (asked && asked.length === 0) break;
            let answers: Map<string, number[] | Error>;
            try {
              answers = reassembleByHeader(await send(`06${hex(base)}`), can.headerHexDigits);
            } catch (err) {
              if (base === 0 && err instanceof NoDataError) {
                return { supported: false, protocol: can.name, modules: [], note: "No module answered the request for supported monitor tests (Mode 06), so this vehicle may not provide them." };
              }
              if (base === 0) throw err;
              const message = err instanceof NoDataError ? "advertised more monitor tests but did not answer" : (err instanceof Error ? err.message : String(err));
              for (const m of asked!) m.errors[`support_${hex(base)}`] = message;
              break;
            }
            for (const m of asked ?? []) if (!answers.has(m.address)) m.errors[`support_${hex(base)}`] = "advertised more monitor tests but did not answer";
            for (const [address, payload] of answers) {
              if (asked && !asked.some(m => m.address === address)) continue;
              const m = module(address);
              if (payload instanceof Error) m.errors[`support_${hex(base)}`] = payload.message;
              else if (!isNegative06(payload)) {
                try {
                  for (const mid of supportedMids(payload, base)) m.mids.add(mid);
                } catch (err) {
                  m.errors[`support_${hex(base)}`] = err instanceof Error ? err.message : String(err);
                }
              }
            }
          }
          const wanted = new Set<number>();
          for (const m of modules.values()) {
            for (const mid of m.mids) {
              if (SUPPORT_MIDS.includes(mid)) continue;
              if (!monitor || monitor === "all" || describeMid(mid).group === monitor) wanted.add(mid);
            }
          }
          for (const mid of [...wanted].sort((a, b) => a - b)) {
            const asked = [...modules.values()].filter(m => m.mids.has(mid));
            let answers: Map<string, number[] | Error>;
            try {
              answers = reassembleByHeader(await send(`06${hex(mid)}`), can.headerHexDigits);
            } catch (err) {
              const message = err instanceof NoDataError ? "advertised this monitor but did not answer" : (err instanceof Error ? err.message : String(err));
              for (const m of asked) m.errors[hex(mid)] = message;
              continue;
            }
            for (const m of asked) {
              const payload = answers.get(m.address);
              if (!payload) m.errors[hex(mid)] = "advertised this monitor but did not answer";
              else if (payload instanceof Error) m.errors[hex(mid)] = payload.message;
              else if (!isNegative06(payload)) {
                try {
                  m.tests.push(...parseMonitorTests(payload, mid));
                } catch (err) {
                  m.errors[hex(mid)] = err instanceof Error ? err.message : String(err);
                }
              }
            }
          }
          const list = [...modules.values()].sort((a, b) => a.address.localeCompare(b.address));
          const all = list.flatMap(m => m.tests.map(t => ({ address: m.address, ...t })));
          const misfire = all.filter(t => t.result === "counts");
          const cylinders = new Map<string, Record<string, unknown>>();
          for (const t of misfire) {
            const key = `${t.address} ${t.mid}`;
            const entry = cylinders.get(key) ?? { address: t.address, monitor: t.monitor };
            entry[t.tid === "0B" ? "average_last_10_drives" : "this_or_last_drive"] = t.value;
            cylinders.set(key, entry);
          }
          return {
            supported: true,
            protocol: can.name,
            ...(monitor && monitor !== "all" ? { monitor } : {}),
            failed_tests: all.filter(t => t.result === "fail"),
            counts: {
              pass: all.filter(t => t.result === "pass").length,
              fail: all.filter(t => t.result === "fail").length,
              not_run: all.filter(t => t.result === "not_run").length,
            },
            ...(cylinders.size ? { misfire_counts: [...cylinders.values()] } : {}),
            modules: list.map(m => ({
              address: m.address,
              tests: m.tests.filter(t => t.result !== "counts"),
              ...(Object.keys(m.errors).length ? { errors: m.errors } : {}),
            })),
            note: "Each test passes when its value is between min and max as the car itself judges; this is the car's own self-test, not an independent measurement. A test with value, min and max all zero has usually not run since codes were cleared or the battery was disconnected. Tests marked manufacturer_defined have a meaning and unit that only the manufacturer's information gives; unit null with scaling unknown means the numbers are raw. A failed test points to a system, not to a part that must be replaced.",
          };
        });
        return wrap(result);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "clear_dtcs",
    {
      title: "Clear trouble codes (destructive)",
      description: "Clear the stored DTCs of every control module that answers OBD-II requests and turn off the MIL (mode 04); it cannot clear one code or one module alone. Permanent DTCs stay. DESTRUCTIVE: also erases freeze frame data and resets readiness monitors, which can make the vehicle fail an emissions inspection until drive cycles complete. On a real vehicle it is disabled unless the user has enabled it: say so before you ask for approval. Call read_dtcs and read_freeze_frame first, and only call this with confirm=true after the user explicitly agrees, each time.",
      inputSchema: {
        confirm: z.boolean().describe("Must be true. Confirms the user understands freeze frame data will be lost and readiness monitors reset."),
        language: z.enum(["en", "ja"]).optional().describe("Language of the approval question that the app shows the user: ja if the user writes in Japanese, otherwise en (default)"),
      },
      annotations: DESTRUCTIVE,
    },
    async ({ confirm, language }, { signal }) => {
      if (!confirm) {
        return fail(
          "Not cleared. Set confirm=true only after the user explicitly confirms — clearing erases freeze frame evidence and resets readiness monitors."
        );
      }
      if (!session.mock && process.env.OBD2MCP_ENABLE_CLEAR !== "1") {
        return fail("Clearing real vehicle codes is disabled. Enable OBD2MCP_ENABLE_CLEAR=1 only after reviewing the risks and obtaining explicit user consent.");
      }
      const { elm } = session;
      if (!session.mock) {
        const { message, approve } = CLEAR_APPROVAL[language ?? "en"];
        try {
          const response = await server.server.elicitInput({
            mode: "form",
            message,
            requestedSchema: {
              type: "object",
              properties: { approve: { type: "boolean", title: approve, default: false } },
              required: ["approve"],
            },
          }, { timeout: 120000, signal }); // stopping the call withdraws the question
          if (response.action !== "accept" || response.content?.approve !== true) return fail("Not cleared: user approval was not granted.");
        } catch (err) {
          if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) return fail("Not cleared: the approval question was not answered within two minutes. Ask the user whether to show it again.");
          return fail("Not cleared: the MCP client did not provide a usable user confirmation. Use a client that supports form elicitation.");
        }
        // The approval was for the car that was connected when the question was asked.
        if (session.elm !== elm) return fail("Not cleared: the adapter connection was changed while the question was open.");
      }
      try {
        // Every module answers 0101, so afterwards it is known who has to confirm, also when no codes were read before.
        // If this read fails, 04 is sent all the same.
        await elm.answers("0101", "4101").catch(() => undefined);
        // Somebody was heard, for example in live data, who has said nothing about codes. Its own list (0100) tells whether it keeps any.
        if (elm.everyModule.length > elm.modules.length) await elm.answers("0100", "4100").catch(() => undefined);
        const answers = await elm.answers("04", "44");
        // Every module has to confirm: a refusal or silence of one is not hidden by the others. One is there also when its
        // answer to 0101 cannot be used, or when it has only answered something else before.
        const confirmed = answers.flatMap(a => (a.module === null || a.error ? [] : a.module));
        const open = [...answers.filter(a => a.error).map(a => a.error), ...elm.everyModule.filter(m => !answers.some(a => a.module === m)).map(m => `no answer from ${m}`)];
        if (open.length > 0) throw new Error(`Not every control module confirmed "04": ${open.join("; ")}${confirmed.length ? `; confirmed by ${confirmed.join(", ")}` : ""}`);
        return wrap({ cleared: true, ...(confirmed.length > 1 ? { modules: confirmed } : {}), note: "DTCs cleared, MIL reset. Readiness monitors will read incomplete until drive cycles complete." });
      } catch (err) {
        const error = String(err instanceof Error ? err.message : err);
        const hint = clearingHint(error);
        if (!hint) return fail(err);
        return { content: [asText({ error, hint })], isError: true };
      }
    }
  );

  registerPrompts(server);
  registerResources(server, record);
  return server;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
