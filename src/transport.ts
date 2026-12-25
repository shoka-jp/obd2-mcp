import net from "node:net";

/** A byte pipe to an ELM327-style adapter. Commands end with \r; responses end with the '>' prompt. */
export interface Transport {
  open(): Promise<void>;
  /** Send one command and return everything up to (excluding) the next '>' prompt. Only ATZ may be sent more than once. */
  sendRaw(cmd: string, timeoutMs?: number): Promise<string>;
  close(): Promise<void>;
  describe(): string;
  /**
   * The last answer had a NUL byte. sendRaw() leaves NUL bytes out, because the chip can insert them for no reason (ELM327
   * data sheet). But one can also stand where a disturbance has swallowed characters or a whole line.
   */
  readonly hadNul?: boolean;
}

/** Time limit of a normal request, in milliseconds. */
export const DEFAULT_TIMEOUT = 8000;

/**
 * An adapter that loses the car, for example because the ignition is switched off, looks for it again with one protocol
 * after another. It says so at once, so it has not stopped answering, and the request gets this much time, in milliseconds.
 */
const SEARCH_AGAIN = 20000;
const IS_SEARCHING = /SEARCHING|BUS ?INIT/i;

/** An adapter can still have something to say from an earlier session. What comes this soon after opening is thrown away. */
const SETTLE_MS = 250;
/** A reset takes about a second. An answer that may still be on its way is waited for this long. */
const LATE_ANSWER_MS = 2000;
/**
 * What an ELM327 prints besides its name: an echoed command, hex data, a voltage, OK, ? and its messages. This list is
 * short and known. Names are not, because every copy can have its own: any other text counts as one.
 */
const NOT_A_NAME = /^(?:AT\w*|[\dA-F:\s]*|[\d.]+\s*V?|\?|OK|STOPPED|NO ?DATA|ERR\d+|(?:SEARCHING|BUS ?INIT|BUS ?BUSY|UNABLE ?TO|BUFFER ?FULL|LV ?RESET|(?:ACT|LP) ?ALERT).*|.*\b(?:BUS|CAN|DATA|FB|RX) ?ERROR)$/i;
export const isName = (answer: string) => answer.split(/[\r\n]+/).some(line => !NOT_A_NAME.test(line.trim()));

export abstract class StreamTransport implements Transport {
  protected buffer = "";
  hadNul = false;
  private queue: Promise<unknown> = Promise.resolve();
  private waiter: { accept: (s: string) => boolean; resolve: (s: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | null = null;
  private unusable: Error | null = null;
  private afterReset = false;
  /**
   * Increases on every open and close. Events from an earlier connection (a
   * late "close" after reconnecting, for example) carry an older number and
   * are ignored, so they cannot mark the new connection unusable.
   */
  protected generation = 0;

  /** Start a fresh connection: forget the previous failure and any partial answer. */
  protected beginOpen(): number {
    this.unusable = null;
    this.buffer = "";
    return ++this.generation;
  }

  /** Stop listening to the current connection before closing it; requests until the next open fail at once. */
  protected endConnection(): void {
    this.generation++;
    this.fail(new Error("Adapter connection closed"), this.generation);
  }

  abstract open(): Promise<void>;
  abstract close(): Promise<void>;
  abstract describe(): string;
  protected abstract write(data: string): void;

  protected onData(chunk: string, generation = this.generation): void {
    if (generation !== this.generation) return;
    this.buffer += chunk;
    while (this.waiter) {
      const idx = this.buffer.indexOf(">");
      if (idx === -1) return;
      const w = this.waiter;
      const raw = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      const out = raw.replaceAll("\0", "");
      this.hadNul = raw.includes("\0");
      if (!w.accept(out)) continue;
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(out);
    }
  }

  protected fail(err: Error, generation = this.generation): void {
    if (generation !== this.generation) return;
    // Keep the first cause: a socket "close" that follows an error or timeout
    // would otherwise replace the useful message reported on later calls.
    this.unusable ??= err;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  sendRaw(cmd: string, timeoutMs = DEFAULT_TIMEOUT): Promise<string> {
    const run = async () => {
      if (this.unusable) throw new Error(`Adapter connection is unusable; reconnect (the reconnect tool) or restart the server: ${this.unusable.message}`);
      if (cmd !== "ATZ" && this.afterReset) {
        this.afterReset = false;
        // The name may have answered an earlier ATZ than the last one, so another can follow. And characters of an ATZ
        // that came during a reset can be left in the adapter's input and spoil the next command. Let that be ATRV
        // (the adapter's voltage): its answer, even an error, cannot be mistaken for a name.
        await this.ask("ATRV", DEFAULT_TIMEOUT, answer => !isName(answer));
      }
      const answer = await (cmd === "ATZ" ? this.reset(timeoutMs) : this.ask(cmd, timeoutMs));
      if (answer !== undefined) return answer;
      this.unusable = new Error(`Timeout waiting for adapter response to "${cmd}" (${this.limit(cmd, timeoutMs)} ms)`);
      throw this.unusable;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Send a command and wait for its answer. Whatever came before is not the answer. */
  private ask(cmd: string, timeoutMs: number, accept?: (answer: string) => boolean): Promise<string | undefined> {
    this.buffer = "";
    try { this.write(cmd + "\r"); } catch (err) { this.fail(err instanceof Error ? err : new Error(String(err))); }
    return this.nextAnswer(timeoutMs, accept, () => this.limit(cmd, timeoutMs));
  }

  /** The time limit of a command, once a part of its answer may be there. */
  private limit(cmd: string, timeoutMs: number): number {
    return !cmd.startsWith("AT") && IS_SEARCHING.test(this.buffer) ? Math.max(timeoutMs, SEARCH_AGAIN) : timeoutMs;
  }

  /**
   * The next answer that `accept` takes; others are dropped. Undefined when none comes in time. `limit` is asked when the
   * time is over, and can allow more.
   */
  private nextAnswer(timeoutMs: number, accept: (answer: string) => boolean = () => true, limit = () => timeoutMs): Promise<string | undefined> {
    return new Promise((resolve, reject) => {
      if (this.unusable) return reject(this.unusable);
      const giveUp = () => {
        this.waiter = null;
        resolve(undefined);
      };
      const timer = setTimeout(() => {
        if (limit() > timeoutMs) this.waiter!.timer = setTimeout(giveUp, limit() - timeoutMs);
        else giveUp();
      }, timeoutMs);
      this.waiter = { accept, resolve, reject, timer };
      this.onData(""); // it may be here already
    });
  }

  /**
   * Reset the adapter (ATZ) and return its name. An adapter can lose the first command after the link is up, so ATZ is
   * sent again within the time limit; no other command is ever repeated. An answer that belongs to an earlier session
   * or to an earlier ATZ must not be taken for the answer to the next command, or all that follow would be shifted.
   */
  private async reset(timeoutMs: number): Promise<string | undefined> {
    this.afterReset = true;
    const end = performance.now() + timeoutMs;
    await this.nextAnswer(SETTLE_MS, () => false);
    const tries = timeoutMs < 10000 ? 2 : 3; // each gets clearly more time than a reset takes
    let answer: string | undefined;
    let unanswered = 0;
    for (let sent = 1; sent <= tries; sent++) {
      answer = await this.ask("ATZ", (end - performance.now()) / (tries - sent + 1));
      if (answer === undefined) {
        unanswered++;
        continue;
      }
      // Not a name: it may be from an earlier session, so give the name a moment to follow.
      while (!isName(answer) && performance.now() < end) {
        const next = await this.nextAnswer(Math.min(LATE_ANSWER_MS, end - performance.now()));
        if (next === undefined) break;
        answer = next;
      }
      // "OK" or nothing but a prompt can be all that an adapter says to ATZ. Anything else, such as STOPPED or ?, means
      // that this ATZ was lost: it only ended a request, or was added to what the adapter's input still held.
      if (!isName(answer) && !/^(?:ATZ|OK|\s)*$/i.test(answer)) continue;
      for (; unanswered > 0; unanswered--) {
        if ((await this.nextAnswer(LATE_ANSWER_MS)) === undefined) break;
      }
      break;
    }
    return answer;
  }
}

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
