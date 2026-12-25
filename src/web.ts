import { BLE_SERVICES, selectBleLink, type Link } from "./ble-layouts.js";
import { identify } from "./identify.js";
import { StreamTransport } from "./stream.js";

/**
 * Adapters that a page in a browser can reach: a serial port (USB, or classic Bluetooth after pairing) with Web Serial, and
 * Bluetooth LE with Web Bluetooth. The page asks for the device, because the browser shows its dialog only after a tap.
 * Tried with made-up devices only.
 */

const STILL_CONNECTING_MS = 5000;
const GIVE_UP_MS = 20000;

/** A Bluetooth connection can take long, and can hang. `tell` is called once when it takes longer than 5 seconds. After 20 it is over, or as soon as `signal` says so. */
function patiently<T>(attempt: Promise<T>, signal: AbortSignal, tell: () => void = () => {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const slow = setTimeout(tell, STILL_CONNECTING_MS);
    const limit = setTimeout(() => reject(new Error(`No connection within ${GIVE_UP_MS / 1000} seconds`)), GIVE_UP_MS);
    const done = () => { clearTimeout(slow); clearTimeout(limit); };
    signal.addEventListener("abort", () => { done(); reject(signal.reason); }, { once: true });
    attempt.then(resolve, reject).finally(done);
  });
}

const CLOSE_TIMEOUT_MS = 2000;
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).split("\n")[0].replace(/[\s.]+$/, "");
/** Wait for cleanup, but never for long and never with an error. */
const settled = (work: Promise<unknown> | undefined, ms = CLOSE_TIMEOUT_MS) =>
  Promise.race([Promise.resolve(work).catch(() => undefined), new Promise(resolve => setTimeout(resolve, ms))]);
const CLOSED = () => new Error("Adapter connection closed");

/** The part of SerialPort that is used here. */
export interface WebSerialPort {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number; bufferSize?: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; bluetoothServiceClassId?: string | number };
}

export class WebSerialTransport extends StreamTransport {
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private listening: Promise<void> = Promise.resolve();
  private closing: Promise<void> | undefined;
  private attempt = new AbortController();
  constructor(private port: WebSerialPort, private baudRate = 38400, private stillConnecting?: () => void) { super(); }

  describe(): string { return `serial:browser@${this.baudRate}`; }

  async open(): Promise<void> {
    const gen = this.beginOpen();
    const { signal } = (this.attempt = new AbortController());
    // The default buffer of 255 bytes overflows when the page is busy for a moment.
    const opened = this.port.open({ baudRate: this.baudRate, bufferSize: 4096 });
    try {
      await patiently(opened, signal, this.stillConnecting);
      signal.throwIfAborted();
    } catch (err) {
      // The browser goes on trying, and nobody else would close a port that opens after all.
      void opened.then(() => this.port.close()).catch(() => undefined);
      this.fail(err as Error, gen);
      throw err;
    }
    this.writer = this.port.writable!.getWriter();
    this.listening = this.listen(gen);
  }

  /**
   * A break or a framing error, as at the wrong speed, ends the stream but not the connection: the port then has a new
   * stream. When the device is gone, it has none.
   */
  private async listen(gen: number): Promise<void> {
    const text = new TextDecoder("latin1");
    let problem = new Error("Serial adapter connection closed");
    for (let last, stream = this.port.readable; stream && stream !== last && gen === this.generation; [last, stream] = [stream, this.port.readable]) {
      const reader = (this.reader = stream.getReader());
      try {
        for (let part = await reader.read(); !part.done; part = await reader.read()) this.onData(text.decode(part.value), gen);
        break;
      } catch (err) {
        problem = new Error(`Serial adapter connection closed: ${reason(err)}`);
      } finally {
        reader.releaseLock();
      }
    }
    this.fail(problem, gen);
  }

  protected write(data: string): void {
    const gen = this.generation;
    if (!this.writer) throw new Error("Serial adapter is not connected");
    this.writer.write(new TextEncoder().encode(data)).catch(err => this.fail(new Error(`Serial adapter connection closed: ${reason(err)}`), gen));
  }

  /** "Stop" and the end of readCar() or probeSerial() meet here: whoever comes second waits for the first, and then the port is free. */
  close(): Promise<void> {
    return (this.closing ??= this.end().finally(() => { this.closing = undefined; }));
  }

  private async end(): Promise<void> {
    this.endConnection();
    this.attempt.abort(CLOSED());
    const { reader, writer } = this;
    this.reader = this.writer = null;
    // close() of the port fails as long as somebody holds one of its streams.
    await settled(reader?.cancel());
    await settled(this.listening);
    await settled(writer?.abort());
    try { writer?.releaseLock(); } catch { /* already gone */ }
    await settled(this.port.close());
  }
}

export interface WebCharacteristic extends EventTarget {
  readonly uuid: string;
  readonly properties: object;
  readonly value?: DataView | null;
  startNotifications(): Promise<unknown>;
  writeValueWithResponse(data: Uint8Array): Promise<void>;
  writeValueWithoutResponse(data: Uint8Array): Promise<void>;
}
/** The part of BluetoothDevice that is used here. */
export interface WebBluetoothDevice extends EventTarget {
  readonly gatt?: {
    readonly connected: boolean;
    connect(): Promise<{ getPrimaryServices(): Promise<Array<{ uuid: string; getCharacteristics(): Promise<WebCharacteristic[]> }>> }>;
    disconnect(): void;
  };
}

/** For navigator.bluetooth.requestDevice(): without optionalServices the browser hides the services from the page. */
const BLE_NAMES = ["OBD", "IOS-V", "V-LINK", "Vlink", "vLink", "Vgate", "vgate", "iCar", "VEEPEAK", "Veepeak", "Viecar", "Carista", "KONNWEI", "ELM"];
export const bleRequest = (all = false) => (all
  ? { acceptAllDevices: true, optionalServices: BLE_SERVICES }
  : { filters: [...BLE_SERVICES.map(service => ({ services: [service] })), ...BLE_NAMES.map(namePrefix => ({ namePrefix }))], optionalServices: BLE_SERVICES });

const RETRY_AFTER_MS = 1000;
/** Many adapters take no more than this at once. */
const CHUNK_BYTES = 20;
const PROPERTIES = ["notify", "indicate", "write", "writeWithoutResponse"];
type WebLink = Link<{ uuid: string; properties: string[]; at: WebCharacteristic }>;
/** The browser has an error for "there are none". */
const orNone = (err: unknown): never[] => { if ((err as Error)?.name === "NotFoundError") return []; throw err; };

export class WebBluetoothTransport extends StreamTransport {
  private link: WebLink | null = null;
  private writing: Promise<void> = Promise.resolve();
  private attempt = new AbortController();
  /** Ends the listeners of one connection. */
  private listening = new AbortController();
  constructor(private device: WebBluetoothDevice, private stillConnecting?: () => void) { super(); }

  describe(): string { return "ble:browser"; }

  async open(): Promise<void> {
    const gen = this.beginOpen();
    const { signal } = (this.attempt = new AbortController());
    try {
      const link = await patiently(this.connectTwice(gen, signal), signal, this.stillConnecting);
      signal.throwIfAborted();
      if (!link) throw new Error("No known serial layout on this Bluetooth LE device, so nothing was sent to it");
      this.link = link;
      this.writing = Promise.resolve();
    } catch (err) {
      const error = new Error(`Could not connect to the Bluetooth LE adapter: ${reason(err)}`);
      if (gen === this.generation) {
        this.fail(error, gen);
        await this.close();
      }
      throw error;
    }
  }

  /** On Android the first attempt often fails although the adapter is there, and the next one works. */
  private async connectTwice(gen: number, signal: AbortSignal): Promise<WebLink | undefined> {
    try {
      return await this.connect(gen, signal);
    } catch {
      signal.throwIfAborted();
      this.device.gatt!.disconnect();
      await new Promise(resolve => setTimeout(resolve, RETRY_AFTER_MS));
      signal.throwIfAborted();
      return this.connect(gen, signal);
    }
  }

  private async connect(gen: number, signal: AbortSignal): Promise<WebLink | undefined> {
    const gatt = this.device.gatt!;
    this.listening.abort();
    const listening = (this.listening = new AbortController());
    const step = async <T>(work: Promise<T>): Promise<T> => {
      const result = await work;
      signal.throwIfAborted();
      return result;
    };
    const server = await step(gatt.connect());
    const services = [];
    // One after the other: a second question at the same time is refused.
    for (const service of await step(server.getPrimaryServices().catch(orNone))) {
      const characteristics = (await step(service.getCharacteristics().catch(orNone))).map(at => ({ uuid: at.uuid, properties: PROPERTIES.filter(name => (at.properties as Record<string, unknown>)[name]), at }));
      services.push({ uuid: service.uuid, characteristics });
    }
    const link = selectBleLink(services);
    if (!link) return undefined;
    const text = new TextDecoder("latin1");
    const { at } = link.notify;
    at.addEventListener("characteristicvaluechanged", () => { if (at.value) this.onData(text.decode(at.value), gen); }, { signal: listening.signal });
    await step(at.startNotifications());
    this.device.addEventListener("gattserverdisconnected", () => this.fail(new Error("Bluetooth LE adapter connection closed"), gen), { signal: listening.signal });
    if (!gatt.connected) throw new Error("the connection was lost at once");
    return link;
  }

  protected write(data: string): void {
    const { link, generation: gen } = this;
    if (!link) throw new Error("Bluetooth LE adapter is not connected");
    const bytes = new TextEncoder().encode(data);
    // One write at a time: the browser refuses a second one.
    this.writing = this.writing.then(async () => {
      for (let i = 0; i < bytes.length && this.generation === gen; i += CHUNK_BYTES) {
        const part = bytes.slice(i, i + CHUNK_BYTES);
        await (link.withoutResponse ? link.write.at.writeValueWithoutResponse(part) : link.write.at.writeValueWithResponse(part));
      }
    }).catch(err => this.fail(new Error(`Bluetooth LE adapter did not accept the data: ${reason(err)}`), gen));
  }

  async close(): Promise<void> {
    this.endConnection();
    this.attempt.abort(CLOSED());
    this.listening.abort();
    this.link = null;
    this.device.gatt?.disconnect();
  }
}

/** USB adapters are usually set to 38400 baud; some low-cost ones use 115200 or 9600. Bluetooth has no speed. */
const RATES = [38400, 115200, 9600];
export type SerialProbe = { baudRate: number; adapter: string } | { problem: "silent" | "not_elm327" | "error"; detail: string };
export interface ProbeOptions { rates?: number[]; timeoutMs?: number; tell?: (baudRate: number) => void; stillConnecting?: () => void; signal?: AbortSignal }

/** Which speed the adapter on this port has. Asks only the adapter (ATZ), and leaves the port closed. */
export async function probeSerial(port: WebSerialPort, { rates = RATES, timeoutMs = 4000, tell, stillConnecting, signal }: ProbeOptions = {}): Promise<SerialProbe> {
  let result: SerialProbe = { problem: "silent", detail: "No answer from this device" };
  for (const baudRate of port.getInfo().bluetoothServiceClassId === undefined ? rates : rates.slice(0, 1)) {
    tell?.(baudRate);
    const transport = new WebSerialTransport(port, baudRate, stillConnecting);
    const stop = () => void transport.close();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      signal?.throwIfAborted();
      await transport.open();
      const answer = await identify(transport, timeoutMs);
      if (answer.status !== "not_elm327") return { baudRate, adapter: answer.adapter };
      result = { problem: "not_elm327", detail: `Not an ELM327 adapter: ${answer.detail}` };
    } catch (err) {
      // Silence can be the wrong speed. A port that cannot be opened, or is gone, does not get better with another one.
      if (signal?.aborted) return { problem: "error", detail: "The report was stopped before it began" };
      const detail = reason(err);
      if (!/^Timeout waiting/.test(detail)) return { problem: "error", detail };
    } finally {
      signal?.removeEventListener("abort", stop);
      await transport.close();
    }
  }
  return result;
}
