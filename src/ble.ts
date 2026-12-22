import { StreamTransport } from "./transport.js";

/**
 * Bluetooth LE transport for ELM327 adapters that never appear as a serial
 * port (often labeled "BLE" and sold for iPhone).
 *
 * Experimental: checked with simulated Bluetooth devices only, not with a real
 * adapter. The Bluetooth library is not installed with obd2-mcp; users who want
 * this add it themselves, and it is loaded only when a BLE connection or a BLE
 * search is requested.
 */
export const BLE_PACKAGE = "@stoprocent/noble";

const POWER_TIMEOUT_MS = 5000;
const SCAN_TIMEOUT_MS = 12000;
const CONNECT_TIMEOUT_MS = 25000;
const CLOSE_TIMEOUT_MS = 2000;
/** Payload of the smallest BLE packet; longer commands are split. */
const CHUNK_BYTES = 20;

/** The part of @stoprocent/noble used here. */
export interface BleCharacteristic {
  uuid: string;
  properties: string[];
  on(event: "data", listener: (data: Uint8Array) => void): unknown;
  removeListener(event: "data", listener: (data: Uint8Array) => void): unknown;
  subscribeAsync(): Promise<unknown>;
  writeAsync(data: Buffer, withoutResponse: boolean): Promise<void>;
}
export interface BleService {
  uuid: string;
  characteristics: BleCharacteristic[] | null;
}
export interface BlePeripheral {
  id: string;
  state: string;
  advertisement?: { localName?: string; serviceUuids?: string[] };
  on(event: "disconnect", listener: () => void): unknown;
  removeListener(event: "disconnect", listener: () => void): unknown;
  connectAsync(): Promise<void>;
  cancelConnect(): void;
  disconnectAsync(): Promise<void>;
  discoverAllServicesAndCharacteristicsAsync(): Promise<{ services: BleService[] }>;
}
export interface BleCentral {
  waitForPoweredOnAsync(timeout?: number): Promise<void>;
  startScanningAsync(serviceUuids?: string[], allowDuplicates?: boolean): Promise<void>;
  stopScanningAsync(): Promise<void>;
  on(event: "discover", listener: (peripheral: BlePeripheral) => void): unknown;
  removeListener(event: "discover", listener: (peripheral: BlePeripheral) => void): unknown;
}
export type BleLoader = () => Promise<BleCentral>;

const DOCS = "See docs/troubleshooting.md.";

const loadNoble: BleLoader = async () => {
  // Not a literal, so TypeScript does not require the optional package.
  const name: string = BLE_PACKAGE;
  const mod = (await import(name)) as { default?: BleCentral } & BleCentral;
  return mod.default ?? mod;
};

export async function loadBle(load: BleLoader = loadNoble): Promise<BleCentral> {
  try {
    return await load();
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    if ((error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND" && error.message.includes(BLE_PACKAGE)) {
      throw new Error(
        `Bluetooth LE needs the "${BLE_PACKAGE}" package, which is not installed with obd2-mcp (it is an optional dependency you add yourself). ` +
          "The Claude Desktop extension cannot use it yet. See docs/adapters.md, or use a USB, classic Bluetooth or WiFi adapter."
      );
    }
    throw new Error(`Could not start Bluetooth LE: ${error.message}. ${DOCS}`);
  }
}

/**
 * Bluetooth device ID as reported by find_adapter: a hardware address (12 hex
 * digits; Windows, Linux) or a per-computer UUID (32 hex digits; macOS).
 * Separators are optional. Returns undefined for anything else, including a
 * device name: names are not unique, so a neighbor's adapter could match.
 */
export function parseBleId(text: string): string | undefined {
  const value = text.trim().toLowerCase();
  if (/^[0-9a-f]{12}$|^[0-9a-f]{32}$/.test(value)) return value;
  if (/^[0-9a-f]{2}([:-])[0-9a-f]{2}(\1[0-9a-f]{2}){4}$/.test(value)) return value.replace(/[:-]/g, "");
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) return value.replace(/-/g, "");
  return undefined;
}

/**
 * Serial-over-BLE layouts used by common ELM327-compatible adapters. Only these
 * are written to; an unknown device is disconnected without sending anything.
 */
const PROFILES = [
  { service: "18f0", notify: "2af0", write: "2af1" }, // for example Vgate adapters named IOS-Vlink
  { service: "fff0", notify: "fff1", write: "fff2" },
  { service: "ffe0", notify: "ffe1", write: "ffe1" },
  { service: "6e400001b5a3f393e0a9e50e24dcca9e", notify: "6e400003b5a3f393e0a9e50e24dcca9e", write: "6e400002b5a3f393e0a9e50e24dcca9e" }, // Nordic UART
] as const;

function shortUuid(uuid: string): string {
  const value = uuid.toLowerCase().replace(/-/g, "");
  return /^0000([0-9a-f]{4})00001000800000805f9b34fb$/.exec(value)?.[1] ?? value;
}

export interface BleLink {
  notify: BleCharacteristic;
  write: BleCharacteristic;
  withoutResponse: boolean;
}

export function selectBleLink(services: BleService[]): BleLink | undefined {
  for (const profile of PROFILES) {
    for (const service of services) {
      if (shortUuid(service.uuid) !== profile.service) continue;
      const find = (uuid: string) => service.characteristics?.find(c => shortUuid(c.uuid) === uuid);
      const notify = find(profile.notify);
      const write = find(profile.write);
      if (!notify || !write) continue;
      if (!notify.properties.includes("notify") && !notify.properties.includes("indicate")) continue;
      const withResponse = write.properties.includes("write");
      if (!withResponse && !write.properties.includes("writeWithoutResponse")) continue;
      return { notify, write, withoutResponse: !withResponse };
    }
  }
  return undefined;
}

/** Names common ELM327-compatible BLE adapters advertise. A matching name does not prove what the device is. */
const ADAPTER_NAME = /obd|elm\s?327|v-?link|vgate|\bicar|veepeak|carista|viecar|vieplay|konnwei/i;

export interface BleDeviceSummary {
  /** Value for use_adapter, --connection or OBD2MCP_CONNECTION. */
  connection: string;
  name: string | null;
  /** True when the advertised name looks like an OBD-II adapter. */
  likely: boolean;
}

/**
 * Devices nearby that could be an adapter: the name looks like one, or the
 * device advertises one of the serial layouts above. Other people's phones,
 * watches and headphones are left out of the result.
 */
export async function scanBleDevices(options: { load?: BleLoader; timeoutMs?: number } = {}): Promise<BleDeviceSummary[]> {
  const central = await poweredOn(options.load);
  const seen = new Map<string, BlePeripheral>();
  await scan(central, options.timeoutMs ?? 6000, peripheral => {
    seen.set(peripheral.id, peripheral);
    return false;
  });
  const devices: BleDeviceSummary[] = [];
  for (const { id, advertisement } of seen.values()) {
    const name = advertisement?.localName?.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) || null;
    const likely = name !== null && ADAPTER_NAME.test(name);
    const known = (advertisement?.serviceUuids ?? []).some(uuid => PROFILES.some(p => p.service === shortUuid(uuid)));
    if (likely || known) devices.push({ connection: `ble:${parseBleId(id) ?? id}`, name, likely });
  }
  return devices.sort((a, b) => Number(b.likely) - Number(a.likely) || (a.name ?? "~").localeCompare(b.name ?? "~", "en"));
}

async function poweredOn(load?: BleLoader): Promise<BleCentral> {
  const central = await loadBle(load);
  try {
    await central.waitForPoweredOnAsync(POWER_TIMEOUT_MS);
  } catch {
    throw new Error(`Bluetooth is off, missing, or this program is not allowed to use it. Turn Bluetooth on and check the system's Bluetooth permission. ${DOCS}`);
  }
  return central;
}

/** Scan until `accept` returns true or the time is up. Always stops scanning. */
async function scan(central: BleCentral, timeoutMs: number, accept: (peripheral: BlePeripheral) => boolean): Promise<BlePeripheral | undefined> {
  let onDiscover: ((peripheral: BlePeripheral) => void) | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = new Promise<BlePeripheral | undefined>(resolve => {
      onDiscover = peripheral => {
        if (accept(peripheral)) resolve(peripheral);
      };
      central.on("discover", onDiscover);
      timer = setTimeout(() => resolve(undefined), timeoutMs);
    });
    // Racing the start against the timer keeps a stuck Bluetooth stack from blocking the call.
    const started = central.startScanningAsync([], false);
    started.catch(() => undefined); // still reported by the race below when it comes first
    await Promise.race([started, result]);
    return await result;
  } finally {
    clearTimeout(timer);
    if (onDiscover) central.removeListener("discover", onDiscover);
    await limit(central.stopScanningAsync());
  }
}

/** Wait for cleanup, but never for long and never with an error. */
async function limit(promise: Promise<unknown>, ms = CLOSE_TIMEOUT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([promise.catch(() => undefined), new Promise(resolve => { timer = setTimeout(resolve, ms); })]);
  clearTimeout(timer);
}

export class BleTransport extends StreamTransport {
  private link: BleLink | null = null;
  /** Undoes the current connection: listeners first, then the Bluetooth link. */
  private release: (() => Promise<void>) | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private id: string,
    private options: { load?: BleLoader; scanTimeoutMs?: number; connectTimeoutMs?: number } = {}
  ) {
    super();
  }

  describe(): string {
    return `ble:${this.id}`;
  }

  async open(): Promise<void> {
    const gen = this.beginOpen();
    const timeoutMs = this.options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs} ms connecting to the Bluetooth LE adapter. Keep it plugged in and close to the computer, and disconnect it from any phone app. ${DOCS}`)), timeoutMs);
    });
    try {
      await Promise.race([this.connect(gen), deadline]);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (this.generation === gen) {
        this.fail(error, gen);
        this.generation++; // a connection that still completes later is stale and closes itself
        await this.drop();
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async connect(gen: number): Promise<void> {
    const check = () => {
      if (this.generation !== gen) throw new Error("Bluetooth LE adapter connection closed");
    };
    const central = await poweredOn(this.options.load);
    check();
    const peripheral = await scan(central, this.options.scanTimeoutMs ?? SCAN_TIMEOUT_MS, p => this.generation !== gen || parseBleId(p.id) === this.id);
    check();
    if (!peripheral) {
      throw new Error(`The Bluetooth LE adapter was not found nearby. Check that it is plugged in with the ignition on, close to the computer, and not connected to a phone app. ${DOCS}`);
    }

    let notify: BleCharacteristic | undefined;
    const onData = (data: Uint8Array) => this.onData(Buffer.from(data).toString("latin1"), gen);
    const onDisconnect = () => this.fail(new Error("Bluetooth LE adapter connection closed"), gen);
    const release = async () => {
      peripheral.removeListener("disconnect", onDisconnect);
      notify?.removeListener("data", onData);
      if (peripheral.state === "connecting") peripheral.cancelConnect();
      else if (peripheral.state !== "disconnected" && peripheral.state !== "error") await limit(peripheral.disconnectAsync());
    };
    this.release = release;
    peripheral.on("disconnect", onDisconnect);
    try {
      await peripheral.connectAsync();
      check();
      const { services } = await peripheral.discoverAllServicesAndCharacteristicsAsync();
      check();
      const link = selectBleLink(services);
      if (!link) throw new Error(`This Bluetooth LE device does not offer a serial layout obd2-mcp knows, so nothing was sent to it. ${DOCS}`);
      notify = link.notify;
      notify.on("data", onData);
      await notify.subscribeAsync();
      check();
      this.link = link;
      this.writing = Promise.resolve();
    } catch (err) {
      // After close() or a timeout nobody else knows about this link any more.
      if (this.generation !== gen) await release();
      throw err;
    }
  }

  protected write(data: string): void {
    const link = this.link;
    const gen = this.generation;
    if (!link) throw new Error("Bluetooth LE adapter is not connected");
    const bytes = Buffer.from(data, "latin1");
    // One write at a time: the library reports only the latest write's result.
    this.writing = this.writing.then(async () => {
      for (let i = 0; i < bytes.length && this.generation === gen; i += CHUNK_BYTES) {
        await link.write.writeAsync(bytes.subarray(i, i + CHUNK_BYTES), link.withoutResponse);
      }
    }).catch(err => this.fail(err instanceof Error ? err : new Error(String(err)), gen));
  }

  private async drop(): Promise<void> {
    const release = this.release;
    this.release = null;
    this.link = null;
    await release?.();
  }

  async close(): Promise<void> {
    this.endConnection();
    await this.drop();
  }
}
