import { BLE_IN_USE, BleTransport, scanBleDevices, type BleDeviceSummary } from "./ble.js";
import { listSerialPorts, type SerialPortSummary } from "./ports.js";
import { isName, SerialTransport, TcpTransport } from "./transport.js";
import type { Transport } from "./transport.js";

/**
 * Find an ELM327 adapter without asking the user for a port name. Most people
 * using obd2-mcp do not know what "COM5" or "/dev/cu.OBDII" means; this checks
 * only ports that look like an OBD-II adapter (a known USB-serial chip, or a
 * Bluetooth serial port), opens each briefly and asks the adapter to identify
 * itself with ATZ. Nothing is sent to the vehicle. On request it also tries the
 * usual WiFi addresses, and nearby Bluetooth LE devices named like an adapter.
 */

/**
 * elm327_like: it answers in the form of an ELM327, but under a name that is not known; use_adapter shows whether it is one.
 * in_use: the adapter this session is already connected to; it is reported but not contacted.
 */
export type ProbeStatus = "elm327_found" | "elm327_like" | "in_use" | "no_answer" | "not_elm327" | "error";

export interface ProbeResult {
  connection: string;
  description: string | null;
  reason: string;
  status: ProbeStatus;
  /** Identity line reported by the adapter, for example "ELM327 v1.5". */
  adapter?: string;
  baud?: number;
  detail?: string;
}

export interface FindAdapterResult {
  found: ProbeResult[];
  checked: ProbeResult[];
  /** Ports that do not look like an adapter, or that the search had no time for (NOT_CHECKED). They were not opened. */
  skipped: Array<{ connection: string; description: string | null }>;
  /** Why a part of the search failed, for example because Bluetooth is off. */
  notes?: string[];
}

export interface DiscoverDeps {
  list?: () => Promise<SerialPortSummary[]>;
  /** Creates the transport used for one probe; tests replace it. */
  open?: (path: string, baud: number) => Transport;
  /** Creates the transport for one WiFi address; tests replace it. */
  openTcp?: (host: string, port: number) => Transport;
  baud?: number;
  timeoutMs?: number;
  /** Also try the usual WiFi adapter addresses (only when the computer has joined the adapter's network). */
  wifi?: boolean;
  /** WiFi addresses to try; defaults to WIFI_ADDRESSES. */
  wifiAddresses?: Array<{ host: string; port: number }>;
  /** Also look for Bluetooth LE adapters nearby (needs the optional Bluetooth package). */
  ble?: boolean;
  /** Lists nearby Bluetooth LE devices; tests replace it. */
  scanBle?: () => Promise<BleDeviceSummary[]>;
  /** Creates the transport for one Bluetooth LE device; tests replace it. */
  openBle?: (id: string) => Transport;
  /** The connection this session has open, as Elm327.describe() gives it: reported, not contacted (Bluetooth LE finds its own). */
  inUse?: string;
}

/**
 * Factory addresses of common WiFi ELM327 adapters: most clones use
 * 192.168.0.10:35000; OBDLink MX WiFi uses 192.168.0.74:23.
 */
export const WIFI_ADDRESSES = [
  { host: "192.168.0.10", port: 35000 },
  { host: "192.168.0.74", port: 23 },
];

/** Limits for checking one Bluetooth LE device, which was seen a moment ago; connecting to a chosen one may take longer. */
export const BLE_PROBE = { probe: true, scanTimeoutMs: 6000, connectTimeoutMs: 12000 };
/**
 * No further serial port or Bluetooth LE device is checked after these times: MCP clients usually give up after 60 s.
 * A serial port can take 14 s, and the other parts of the search come after it; a Bluetooth LE device can take 24 s.
 */
const SERIAL_LAST_START_MS = 30000;
const BLE_LAST_START_MS = 33000;
export const NOT_CHECKED = "(not checked, the search took too long)";

const IDENTITY = /ELM\s?327[^\r\n>]*|OBDLink[^\r\n>]*|STN\d{4}[^\r\n>]*|v-?Link[^\r\n>]*/i;
/**
 * A copy can have any name, but it answers ATZ in the same form: the echo, if that is on, an empty line, the name, another
 * empty line and ">" right behind it. A console has a prompt as well, but does not print one line between empty ones.
 */
const OTHER_NAME = /^(?:ATZ)?(?:\r\n|\r(?!\n)|\n){2,}([ -~]{2,40})(?:\r\n|\r(?!\n)|\n){2,}$/;
const NOT_AN_ADAPTER = /incoming|debug-console|wlan-debug|modem|^\/dev\/ttyS\d+$/i;
const BLUETOOTH = /bluetooth|rfcomm|obd|elm|v-?link|vgate|icar|spp/i;
/** USB adapters are usually set to 38400 baud; some low-cost ones use 115200 or 9600. */
const USB_BAUDS = [38400, 115200, 9600];

/** Decide which ports to open, and why. Ports that look unrelated are skipped. */
export function adapterCandidates(ports: SerialPortSummary[]): {
  candidates: Array<{ port: SerialPortSummary; reason: string; usb: boolean }>;
  skipped: SerialPortSummary[];
} {
  const candidates: Array<{ port: SerialPortSummary; reason: string; usb: boolean }> = [];
  const skipped: SerialPortSummary[] = [];
  for (const port of ports) {
    const text = `${port.path} ${port.description ?? ""} ${port.manufacturer ?? ""}`;
    if (NOT_AN_ADAPTER.test(port.path) || NOT_AN_ADAPTER.test(port.description ?? "")) {
      skipped.push(port);
    } else if (port.usb_serial_chip) {
      candidates.push({ port, reason: `USB-serial chip ${port.usb_serial_chip}`, usb: true });
    } else if (/^\/dev\/tty(USB|ACM)\d+$/.test(port.path)) {
      // On Linux these names are always USB serial devices, even when the chip is unknown.
      candidates.push({ port, reason: "Linux USB serial device", usb: true });
    } else if (BLUETOOTH.test(text)) {
      candidates.push({ port, reason: "Bluetooth or OBD-named serial port", usb: false });
    } else {
      skipped.push(port);
    }
  }
  return { candidates, skipped };
}

/**
 * A second connection to the adapter in use fails (a serial port opens only once) or, on a WiFi adapter that accepts
 * it, ATZ resets the settings the session relies on. macOS lists /dev/tty.X for the port that is used as /dev/cu.X.
 */
function sameConnection(connection: string, inUse: string | undefined): boolean {
  const plain = (text: string) => text.replace(/^(serial:.*)@\d+$/, "$1").replace("/dev/tty.", "/dev/cu.");
  return inUse !== undefined && plain(connection) === plain(inUse);
}
const IN_USE = { reason: "Adapter this session uses, so it was not contacted", status: "in_use" } as const;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Open one connection, send ATZ and read the identity. Always closes the connection. */
async function probe(name: string, transport: Transport, timeoutMs: number, openTimeoutMs = timeoutMs + 4000) {
  try {
    await withTimeout(transport.open(), openTimeoutMs, `Opening ${name} took too long`);
    const reply = await transport.sendRaw("ATZ", timeoutMs);
    const identity = IDENTITY.exec(reply)?.[0].trim();
    if (identity) return { status: "elm327_found" as const, adapter: identity };
    const other = OTHER_NAME.exec(reply)?.[1].trim();
    if (other && isName(other)) return { status: "elm327_like" as const, adapter: other };
    return { status: "not_elm327" as const, detail: reply.trim().slice(0, 80) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === BLE_IN_USE) return { status: "in_use" as const }; // the session began to connect to it during the search
    return /Timeout waiting/.test(message) ? { status: "no_answer" as const } : { status: "error" as const, detail: message.slice(0, 200) };
  } finally {
    await transport.close().catch(() => undefined);
  }
}

export async function findAdapters(deps: DiscoverDeps = {}): Promise<FindAdapterResult> {
  const list = deps.list ?? (() => listSerialPorts());
  const open = deps.open ?? ((path: string, baud: number) => new SerialTransport(path, baud));
  const baud = deps.baud ?? 38400;
  const timeoutMs = deps.timeoutMs ?? 4000;
  const started = Date.now();
  // One part of the search that fails must not discard what the others find.
  const notes: string[] = [];
  const attempt = <T>(search: Promise<T[]>) => search.catch((err): T[] => {
    notes.push(err instanceof Error ? err.message : String(err));
    return [];
  });
  const { candidates, skipped } = adapterCandidates(await attempt(list()));
  const checked: ProbeResult[] = [];
  const late: FindAdapterResult["skipped"] = [];
  for (const { port, reason, usb } of candidates) {
    if (sameConnection(port.connection, deps.inUse)) {
      checked.push({ connection: port.connection, description: port.description, ...IN_USE });
      continue;
    }
    if (Date.now() - started > SERIAL_LAST_START_MS) {
      late.push({ connection: port.connection, description: `${port.description ?? port.path} ${NOT_CHECKED}` });
      continue;
    }
    // Bluetooth serial ports ignore the baud rate, so one attempt is enough.
    const bauds = usb ? [baud, ...USB_BAUDS.filter(b => b !== baud)] : [baud];
    let result: ProbeResult = { connection: port.connection, description: port.description, reason, status: "no_answer" };
    for (const rate of bauds) {
      const outcome = await probe(port.path, open(port.path, rate), timeoutMs);
      result = { connection: port.connection, description: port.description, reason, ...outcome, ...("adapter" in outcome ? { baud: rate } : {}) };
      // Only a silent port is worth retrying at another speed.
      if (outcome.status !== "no_answer") break;
    }
    checked.push(result);
  }
  if (deps.wifi) {
    const openTcp = deps.openTcp ?? ((host: string, port: number) => new TcpTransport(host, port, 2000));
    for (const { host, port } of deps.wifiAddresses ?? WIFI_ADDRESSES) {
      const connection = `tcp:${host}:${port}`;
      if (sameConnection(connection, deps.inUse)) {
        checked.push({ connection, description: "Common WiFi adapter address", ...IN_USE });
        continue;
      }
      const outcome = await probe(connection, openTcp(host, port), timeoutMs, 3000);
      // An address nobody answers on is not worth listing as an error.
      const status = outcome.status === "error" && /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|took too long|Timed out/i.test(outcome.detail ?? "") ? "no_answer" : outcome.status;
      checked.push({ connection, description: "Common WiFi adapter address", reason: "WiFi adapter factory address", ...outcome, status });
    }
  }
  const skippedBle: FindAdapterResult["skipped"] = [];
  if (deps.ble) {
    const openBle = deps.openBle ?? ((id: string) => new BleTransport(id, BLE_PROBE));
    for (const device of await attempt((deps.scanBle ?? (() => scanBleDevices()))())) {
      if (device.inUse) {
        checked.push({ connection: device.connection, description: device.name, reason: "Bluetooth LE adapter this session uses, so it was not contacted", status: "in_use" });
        continue;
      }
      const description = device.name ?? "Unnamed Bluetooth LE device";
      // Only a device named like an adapter is contacted; the user can still choose another one.
      if (!device.likely) {
        skippedBle.push({ connection: device.connection, description });
        continue;
      }
      if (Date.now() - started > BLE_LAST_START_MS) {
        skippedBle.push({ connection: device.connection, description: `${description} ${NOT_CHECKED}` });
        continue;
      }
      const outcome = await probe(device.connection, openBle(device.connection.slice("ble:".length)), timeoutMs, 20000);
      checked.push({ connection: device.connection, description: device.name, reason: "Bluetooth LE device named like an OBD-II adapter", ...outcome });
    }
  }
  // Nothing could be searched at all: that is an error, not an empty result.
  if (!deps.wifi && notes.length === (deps.ble ? 2 : 1)) throw new Error(notes.join(" "));
  return {
    found: checked.filter(result => result.status === "elm327_found" || result.status === "in_use"),
    checked,
    skipped: [...skipped.map(port => ({ connection: port.connection, description: port.description })), ...late, ...skippedBle],
    ...(notes.length ? { notes } : {}),
  };
}
