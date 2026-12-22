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
/** BlueZ itself waits 2 s before it drops a link, so a disconnect needs clearly more. */
const DISCONNECT_TIMEOUT_MS = 6000;
/** After this time a closed link counts as gone, even if the library never reports it. */
const LINK_GONE_TIMEOUT_MS = 20000;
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
  once(event: "connect", listener: (error?: Error | null) => void): unknown;
  removeListener(event: "disconnect", listener: () => void): unknown;
  connectAsync(): Promise<void>;
  cancelConnect(): void;
  disconnectAsync(): Promise<void>;
  discoverAllServicesAndCharacteristicsAsync(): Promise<{ services: BleService[] }>;
}
export interface BleCentral {
  /** For example "poweredOff", "unauthorized" or "unsupported". */
  state?: string;
  waitForPoweredOnAsync(timeout?: number): Promise<void>;
  startScanningAsync(serviceUuids?: string[], allowDuplicates?: boolean): Promise<void>;
  stopScanningAsync(): Promise<void>;
  on(event: "discover", listener: (peripheral: BlePeripheral) => void): unknown;
  removeListener(event: "discover", listener: (peripheral: BlePeripheral) => void): unknown;
}
export type BleLoader = () => Promise<BleCentral>;

const DOCS = "See docs/troubleshooting.md.";
const CONNECT_HELP = `Keep it plugged in with the ignition on and close to the computer, disconnect it from any phone app, and try again. ${DOCS}`;

/** A library error as part of a sentence. First line only: load errors go on with folder names of this computer. */
function reason(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n")[0].replace(/[\s.]+$/, "");
}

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
    throw new Error(`Could not start Bluetooth LE: ${reason(error)}. ${DOCS}`);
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

/**
 * Names common ELM327-compatible BLE adapters advertise, but not inside another
 * word ("BobDesk", "TVLink"). A matching name does not prove what the device is.
 */
const ADAPTER_NAME = /(?<![a-z])(?:[ei]?obd|elm\s?327|v-?link|vgate|icar|veepeak|carista|viecar|vieplay|konnwei)/i;

export interface BleDeviceSummary {
  /** Value for use_adapter, --connection or OBD2MCP_CONNECTION. */
  connection: string;
  name: string | null;
  /** True when the advertised name looks like an OBD-II adapter. */
  likely: boolean;
  /** The adapter this session is connected to; it must not be checked again. */
  inUse?: true;
}

/**
 * Devices nearby that could be an adapter: the name looks like one, or the
 * device advertises one of the serial layouts above. Other people's phones,
 * watches and headphones are left out of the result. The adapter in use comes
 * first, also when it does not advertise while connected, as most do not.
 */
export async function scanBleDevices(options: { load?: BleLoader; timeoutMs?: number } = {}): Promise<BleDeviceSummary[]> {
  const central = await poweredOn(options.load);
  const seen = new Map<string, BlePeripheral>();
  await scan(central, options.timeoutMs ?? 6000, peripheral => {
    seen.set(peripheral.id, peripheral);
    return false;
  });
  const used = [...inUse.values()].flatMap(use => (use.device && !use.ending ? [{ ...use.device, inUse: true as const }] : []));
  const devices: BleDeviceSummary[] = [];
  for (const peripheral of seen.values()) {
    const device = summary(peripheral);
    const known = (peripheral.advertisement?.serviceUuids ?? []).some(uuid => PROFILES.some(p => p.service === shortUuid(uuid)));
    if ((device.likely || known) && !used.some(u => u.connection === device.connection)) devices.push(device);
  }
  return [...used, ...devices.sort((a, b) => Number(b.likely) - Number(a.likely) || (a.name ?? "~").localeCompare(b.name ?? "~", "en"))];
}

function summary({ id, advertisement }: BlePeripheral): BleDeviceSummary {
  const name = advertisement?.localName?.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) || null;
  return { connection: `ble:${parseBleId(id) ?? id}`, name, likely: name !== null && ADAPTER_NAME.test(name) };
}

/** The library starts once per process: when that fails, later calls only time out, so the reason is kept. */
const startErrors = new WeakMap<BleCentral, string>();

async function poweredOn(load?: BleLoader): Promise<BleCentral> {
  const central = await loadBle(load);
  try {
    await central.waitForPoweredOnAsync(POWER_TIMEOUT_MS);
  } catch (err) {
    if (!/^Timeout/.test(reason(err))) startErrors.set(central, reason(err));
    const text = startErrors.get(central) ?? central.state ?? reason(err);
    if (text.includes("dbus-next")) {
      // Not the library's own advice: "npm install dbus-next" alone removes a library that was installed with --no-save.
      throw new Error(`Bluetooth LE with NOBLE_BINDINGS=dbus also needs the "dbus-next" package. Install both packages with the one command in docs/adapters.md, then restart the server.`);
    }
    throw new Error(`Bluetooth is off, missing, or this program is not allowed to use it (${text}). Turn Bluetooth on, check the system's Bluetooth permission, and restart the server if that does not help. ${DOCS}`);
  }
  return central;
}

/** The library has one scan for the whole process, and stopping it ends it for everybody. So scans take turns. */
let scans: Promise<unknown> = Promise.resolve();

function scan(central: BleCentral, timeoutMs: number, accept: (peripheral: BlePeripheral) => boolean, signal?: AbortSignal): Promise<BlePeripheral | undefined> {
  const turn = scans.then(() => (signal?.aborted ? undefined : scanNow(central, timeoutMs, accept, signal)));
  scans = turn.catch(() => undefined);
  return turn;
}

/** Scan until `accept` returns true, the time is up or the signal is aborted. Always stops scanning. */
async function scanNow(central: BleCentral, timeoutMs: number, accept: (peripheral: BlePeripheral) => boolean, signal?: AbortSignal): Promise<BlePeripheral | undefined> {
  let onDiscover: ((peripheral: BlePeripheral) => void) | undefined;
  let timer: NodeJS.Timeout | undefined;
  let started: Promise<void> = Promise.resolve();
  try {
    const result = new Promise<BlePeripheral | undefined>(resolve => {
      onDiscover = peripheral => {
        if (accept(peripheral)) resolve(peripheral);
      };
      central.on("discover", onDiscover);
      timer = setTimeout(() => resolve(undefined), timeoutMs);
      signal?.addEventListener("abort", () => resolve(undefined), { once: true });
    });
    // Racing the start against the timer keeps a stuck Bluetooth stack from blocking the call.
    started = central.startScanningAsync([], false);
    started.catch(() => undefined); // still reported by the race below when it comes first
    await Promise.race([started, result]);
    return await result;
  } catch (err) {
    throw new Error(`Could not search for Bluetooth LE devices: ${reason(err)}. Check that Bluetooth is on and try again. ${DOCS}`);
  } finally {
    clearTimeout(timer);
    if (onDiscover) central.removeListener("discover", onDiscover);
    await limit(started); // with BlueZ the library ignores a stop while the scan is still starting
    await limit(central.stopScanningAsync());
  }
}

/** Wait for cleanup, but never for long and never with an error. */
async function limit(promise: Promise<unknown>, ms = CLOSE_TIMEOUT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([promise.catch(() => undefined), new Promise(resolve => { timer = setTimeout(resolve, ms); })]);
  clearTimeout(timer);
}

interface Use {
  /** Set while the adapter is connected. */
  device?: BleDeviceSummary;
  /** Set once a connection was requested, so a link that comes up belongs to this use. */
  connecting?: true;
  /** Ends soon: a check by find_adapter, or a link being closed. Others wait for it instead of failing. */
  ending: boolean;
  /** Resolves when the link is gone and end() was called. */
  over: Promise<void>;
  end(): void;
}

/**
 * Adapters in use, by ID. The library shares one object per adapter in the
 * whole process: a second connection to it fails, and disconnecting it there
 * would cut off the first one. So an adapter has one use at a time.
 */
const inUse = new Map<string, Use>();
export const BLE_IN_USE = "This session already uses this Bluetooth LE adapter, so it was left as it is.";

async function reserve(id: string, probe: boolean, signal: AbortSignal): Promise<Use> {
  for (let other = inUse.get(id); other; other = inUse.get(id)) {
    if (!other.ending) throw new Error(BLE_IN_USE);
    await other.over;
  }
  signal.throwIfAborted();
  let resolve = () => {};
  const over = new Promise<void>(r => { resolve = r; });
  const use: Use = { ending: probe, over, end: () => { inUse.delete(id); resolve(); } };
  signal.addEventListener("abort", () => { use.ending = true; }, { once: true });
  inUse.set(id, use);
  return use;
}

/** Connections and attempts of this process, also those of a search or a switch that is still running. */
const opened = new Set<BleTransport>();

/** For a process that ends: BlueZ would keep its links, and an adapter takes only one. */
export async function closeBle(): Promise<void> {
  await Promise.all([...opened].map(ble => ble.close()));
}

export class BleTransport extends StreamTransport {
  private link: BleLink | null = null;
  /** Gives up the current open(); aborted with the reason. */
  private attempt = new AbortController();
  /** Undoes the current connection: listeners first, then the Bluetooth link. */
  private release: (() => Promise<void>) | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private id: string,
    /** `probe`: a short check that others wait for instead of failing. */
    private options: { load?: BleLoader; scanTimeoutMs?: number; connectTimeoutMs?: number; probe?: boolean } = {}
  ) {
    super();
  }

  describe(): string {
    return `ble:${this.id}`;
  }

  async open(): Promise<void> {
    const gen = this.beginOpen();
    opened.add(this);
    const attempt = (this.attempt = new AbortController());
    const timeoutMs = this.options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    const timer = setTimeout(() => attempt.abort(new Error(`Timed out after ${timeoutMs} ms connecting to the Bluetooth LE adapter. ${CONNECT_HELP}`)), timeoutMs);
    const givenUp = new Promise<never>((_, reject) => attempt.signal.addEventListener("abort", () => reject(attempt.signal.reason), { once: true }));
    try {
      await Promise.race([this.connect(gen, attempt.signal), givenUp]);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (this.generation === gen) {
        this.fail(error, gen);
        this.generation++; // events of this attempt that still arrive are stale
        await this.drop();
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async connect(gen: number, signal: AbortSignal): Promise<void> {
    const central = await poweredOn(this.options.load);
    // Before the scan: with BlueZ, a scan during a disconnect makes the library take the dying link for a working one.
    const use = await reserve(this.id, this.options.probe === true, signal);
    let peripheral: BlePeripheral | undefined;
    let notify: BleCharacteristic | undefined;
    const onData = (data: Uint8Array) => this.onData(Buffer.from(data).toString("latin1"), gen);
    const onDisconnect = () => {
      this.fail(new Error("Bluetooth LE adapter connection closed"), gen);
      void release();
    };
    let released: Promise<void> | undefined;
    const release = () => (released ??= (async () => {
      use.ending = true;
      notify?.removeListener("data", onData);
      peripheral?.removeListener("disconnect", onDisconnect);
      const gone = limit(peripheral ? this.endLink(peripheral) : Promise.resolve(), LINK_GONE_TIMEOUT_MS).then(use.end);
      await limit(gone, DISCONNECT_TIMEOUT_MS);
    })());
    this.release = release;
    // Library errors such as "Disconnected unknown" get a next step, and an attempt that was given up goes no further.
    const step = async <T>(call: Promise<T>): Promise<T> => {
      const result = await call.catch(err => {
        throw new Error(`Could not connect to the Bluetooth LE adapter: ${reason(err)}. ${CONNECT_HELP}`);
      });
      signal.throwIfAborted();
      return result;
    };

    try {
      peripheral = await scan(central, this.options.scanTimeoutMs ?? SCAN_TIMEOUT_MS, p => parseBleId(p.id) === this.id, signal);
      signal.throwIfAborted(); // closed at the last moment: nobody would end a link made after this
      if (!peripheral) {
        throw new Error(`The Bluetooth LE adapter was not found nearby. Check that it is plugged in with the ignition on, close to the computer, and not connected to a phone app. ${DOCS}`);
      }
      use.connecting = true;
      await step(peripheral.connectAsync());
      peripheral.on("disconnect", onDisconnect);
      const { services } = await step(peripheral.discoverAllServicesAndCharacteristicsAsync());
      const link = selectBleLink(services);
      if (!link) {
        const uuids = services.map(service => shortUuid(service.uuid)).join(", ") || "none";
        throw new Error(`No known serial layout on this Bluetooth LE device (services: ${uuids}), so nothing was sent to it. If it is an ELM327 adapter, please report its name and these services. ${DOCS}`);
      }
      notify = link.notify;
      notify.on("data", onData);
      await step(notify.subscribeAsync());
      use.device = summary(peripheral);
      this.link = link;
      this.writing = Promise.resolve();
    } catch (err) {
      await release();
      throw err;
    }
  }

  /** End a link, or the attempt to make one, and wait until the library reports that it is gone. */
  private async endLink(peripheral: BlePeripheral): Promise<void> {
    if (peripheral.state === "connecting") peripheral.cancelConnect();
    // The system can complete an attempt although it was given up, and nobody else would close that link.
    peripheral.once("connect", error => {
      if (!error && !inUse.get(this.id)?.connecting) void limit(peripheral.disconnectAsync());
    });
    if (peripheral.state !== "disconnected" && peripheral.state !== "error") await peripheral.disconnectAsync();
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
    }).catch(err => this.fail(new Error(`Bluetooth LE adapter did not accept the data: ${reason(err)}`), gen));
  }

  private async drop(): Promise<void> {
    opened.delete(this);
    this.attempt.abort(new Error("Bluetooth LE adapter connection closed"));
    this.link = null;
    await this.release?.();
  }

  async close(): Promise<void> {
    this.endConnection();
    await this.drop();
  }
}
