import net from "node:net";
import { StreamTransport } from "./stream.js";

export * from "./stream.js";

const DEFAULT_CONNECT_TIMEOUT = 10000;

/** TCP transport for WiFi ELM327 adapters (commonly 192.168.0.10:35000). */
export class TcpTransport extends StreamTransport {
  private socket: net.Socket | null = null;
  constructor(private host: string, private port: number, private connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT) {
    super();
  }
  describe(): string {
    return `tcp:${this.host.includes(":") ? `[${this.host}]` : this.host}:${this.port}`;
  }
  open(): Promise<void> {
    const gen = this.beginOpen();
    return new Promise((resolve, reject) => {
      const s = net.createConnection({ host: this.host, port: this.port });
      s.setEncoding("ascii");
      // Without a deadline, an unreachable WiFi adapter can leave the first tool
      // call waiting for the operating system's TCP timeout (often 20 s or more).
      const timer = setTimeout(() => {
        const err = new Error(
          `Timed out after ${this.connectTimeoutMs} ms connecting to the adapter at ${this.describe()}. ` +
            "Check that this computer is on the adapter's WiFi network and that the address and port are correct."
        );
        this.fail(err, gen);
        s.destroy();
        reject(err);
      }, this.connectTimeoutMs);
      s.once("connect", () => {
        clearTimeout(timer);
        resolve();
      });
      s.once("error", err => {
        clearTimeout(timer);
        this.fail(err as Error, gen);
        reject(err);
      });
      s.on("data", d => this.onData(String(d), gen));
      s.on("error", err => this.fail(err as Error, gen));
      s.on("close", () => this.fail(new Error("TCP adapter connection closed"), gen));
      this.socket = s;
    });
  }
  protected write(data: string): void {
    this.socket?.write(data);
  }
  close(): Promise<void> {
    this.endConnection();
    this.socket?.destroy();
    this.socket = null;
    return Promise.resolve();
  }
}

type SerialPortModule = { SerialPort: new (options: { path: string; baudRate: number }, callback: (err: Error | null) => void) => any };

/**
 * Add a next step to common errors from opening a serial port. The original
 * error text is kept, because it is what users and maintainers search for.
 */
export function serialOpenError(path: string, err: Error): Error {
  const text = err.message;
  let hint = "Check the port name with obd2-mcp --list-ports (or the list_serial_ports tool).";
  if (/permission denied|EACCES/i.test(text)) {
    hint = "Your user may lack permission for this port; on Linux, add it to the serial group (for example dialout) and sign in again.";
  } else if (/access denied|resource busy|EBUSY|in use/i.test(text)) {
    hint = "Another program may be using the port; close other diagnostic or serial apps and try again.";
  }
  return new Error(`Could not open serial:${path}: ${text}. ${hint} See docs/troubleshooting.md.`);
}

/** Serial transport for USB / Bluetooth-SPP ELM327 adapters. Loads `serialport` lazily. */
export class SerialTransport extends StreamTransport {
  private port: { write(d: string): void; close(cb: (e?: Error | null) => void): void } | null = null;
  constructor(
    private path: string,
    private baudRate: number,
    private load: () => Promise<SerialPortModule> = async () => (await import("serialport")) as unknown as SerialPortModule
  ) {
    super();
  }
  describe(): string {
    return `serial:${this.path}@${this.baudRate}`;
  }
  async open(): Promise<void> {
    let SerialPort: SerialPortModule["SerialPort"];
    try {
      ({ SerialPort } = await this.load());
    } catch {
      throw new Error(
        'The "serialport" package is not installed (it is an optional dependency). ' +
          "Reinstall with build tools available, or use a WiFi adapter via tcp:HOST:PORT, or mock mode."
      );
    }
    const gen = this.beginOpen();
    await new Promise<void>((resolve, reject) => {
      let portRef: { write(d: string): void; close(cb: (e?: Error | null) => void): void } | null = null;
      let opened = false;
      let shouldClose = false;
      const p = new SerialPort({ path: this.path, baudRate: this.baudRate }, (err: Error | null) => {
        if (err) return reject(serialOpenError(this.path, err));
        if (this.generation !== gen) {
          shouldClose = true;
          portRef?.close(() => undefined);
          return reject(new Error("Serial adapter connection closed"));
        }
        opened = true;
        if (portRef) this.port = portRef;
        resolve();
      });
      portRef = p;
      p.setEncoding("ascii");
      p.on("data", (d: unknown) => this.onData(String(d), gen));
      p.on("error", (err: Error) => this.fail(err, gen));
      p.on("close", () => this.fail(new Error("Serial adapter connection closed"), gen));
      if (shouldClose) p.close(() => undefined);
      else if (opened && this.generation === gen) this.port = p;
    });
  }
  protected write(data: string): void {
    this.port?.write(data);
  }
  close(): Promise<void> {
    this.endConnection();
    return new Promise(resolve => {
      const port = this.port;
      this.port = null;
      if (!port) return resolve();
      port.close(() => resolve());
    });
  }
}
