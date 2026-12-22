import type { Transport } from "./transport.js";

export class NoDataError extends Error {
  constructor(cmd: string) {
    super(`Vehicle returned NO DATA for "${cmd}" (parameter not supported, or ignition off)`);
  }
}

/** The adapter could not reach the vehicle at all; its next request starts the search again. */
const NOT_CONNECTED = ["UNABLE TO CONNECT", "BUS INIT"];
const FATAL_PATTERNS = [...NOT_CONNECTED, "CAN ERROR", "BUS ERROR", "STOPPED", "DATA ERROR"];

/**
 * Status text in front of an answer, on its own line or joined to what follows: the protocol search, and a
 * K-line bus initialization that succeeded ("BUS INIT: OK", "BUS INIT: ...OK"). No other "BUS INIT" text
 * matches, so a failed initialization stays an adapter error.
 */
const STATUS_TEXT = /^(?:(?:SEARCHING|BUS INIT:[ .]*OK)[ .]*)+/;

/**
 * Time limit for a request until the vehicle has answered once. The adapter then tries one protocol after
 * another, and each slow K-line initialization takes 2 to 3 seconds (ELM327 data sheet, "Bus Initiation").
 * It stays below the 60 seconds after which MCP clients commonly give up on a tool call.
 */
const SEARCH_TIMEOUT = 30000;

/**
 * For this long after a search that found no vehicle, further requests fail at once. Otherwise a tool that reads
 * many values, or several tools called together, would repeat the whole search for each request.
 */
const SEARCH_PAUSE = 1000;

/** Requests for trouble codes: stored, pending and permanent. */
const CODE_REQUESTS = ["03", "07", "0A"];

/** ELM327 session: initialization, command hygiene, and OBD response parsing. */
export class Elm327 {
  private initialized = false;
  private initializing: Promise<string> | null = null;
  /** Until this is true, the adapter searches for the vehicle's protocol on every request. */
  private vehicleAnswered = false;
  private failedSearch: { at: number; text: string } | null = null;
  /** Serializes requests, so a headers-on section (withHeaders) never interleaves with another request. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private transport: Transport) {}

  describe(): string {
    return this.transport.describe();
  }

  async init(): Promise<string> {
    if (this.initializing) return this.initializing;
    this.initializing = (async () => {
      try {
        await this.transport.open();
        const identity = clean(await this.transport.sendRaw("ATZ", 12000)).join(" ");
        for (const cmd of ["ATE0", "ATL0", "ATS0", "ATH0", "ATSP0"]) {
          const response = clean(await this.transport.sendRaw(cmd));
          if (!response.includes("OK")) throw new Error(`Adapter rejected ${cmd}: ${response.join(" | ")}`);
        }
        this.initialized = true;
        this.vehicleAnswered = false;
        this.failedSearch = null;
        return identity;
      } catch (err) {
        await this.transport.close();
        throw err;
      }
    })();
    try { return await this.initializing; } finally { this.initializing = null; }
  }

  private async ensureInit(): Promise<void> {
    if (!this.initialized) await this.init();
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Send an AT command; return the cleaned response as one line. */
  async at(cmd: string): Promise<string> {
    return this.exclusive(async () => {
      await this.ensureInit();
      return clean(await this.transport.sendRaw(cmd)).join(" ");
    });
  }

  /**
   * Run fn with message headers shown (ATH1), so answers from several control
   * modules can be told apart. fn gets a send function that returns the cleaned
   * response lines (NO DATA and adapter errors throw as in obd()). Headers are
   * turned off again afterwards; if that fails, the session is closed so that
   * the next request re-initializes the adapter instead of misreading headers.
   */
  async withHeaders<T>(fn: (send: (cmd: string) => Promise<string[]>) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      await this.ensureInit();
      return this.headersOn(fn);
    });
  }

  private async headersOn<T>(fn: (send: (cmd: string) => Promise<string[]>) => Promise<T>): Promise<T> {
    const on = clean(await this.transport.sendRaw("ATH1"));
    if (!on.includes("OK")) throw new Error(`Adapter rejected ATH1: ${on.join(" | ")}`);
    try {
      return await fn(cmd => this.lines(cmd));
    } finally {
      let restored = false;
      try {
        restored = clean(await this.transport.sendRaw("ATH0")).includes("OK");
      } catch {
        restored = false;
      }
      if (!restored) await this.close();
    }
  }

  /** Send a command and return its cleaned lines; NO DATA and adapter errors throw. */
  private async lines(cmd: string): Promise<string[]> {
    const toVehicle = !/^AT/i.test(cmd);
    if (toVehicle && this.failedSearch && performance.now() - this.failedSearch.at < SEARCH_PAUSE) {
      throw new Error(`Adapter error for "${cmd}": ${this.failedSearch.text} (not sent: the adapter has just searched for the vehicle)`);
    }
    const lines = clean(await this.transport.sendRaw(cmd, toVehicle && !this.vehicleAnswered ? SEARCH_TIMEOUT : undefined));
    if (lines.some(l => l.includes("NO DATA"))) {
      if (lines.some(l => !l.includes("NO DATA"))) throw new Error(`Ambiguous response to "${cmd}": NO DATA mixed with other responses`);
      throw new NoDataError(cmd);
    }
    const failure = lines.find(l => FATAL_PATTERNS.some(p => l.includes(p)));
    if (failure !== undefined) {
      if (NOT_CONNECTED.some(p => failure.includes(p))) {
        this.vehicleAnswered = false;
        this.failedSearch = { at: performance.now(), text: failure };
      }
      throw new Error(`Adapter error for "${cmd}": ${failure}`);
    }
    if (toVehicle && lines.some(l => /^[0-9A-F:\s]+$/i.test(l))) this.vehicleAnswered = true;
    return lines;
  }

  /**
   * Send an OBD request ("03", "0101", "020200"…) and return the payload bytes
   * that follow `expectPrefix` (hex, no spaces) in the reassembled response.
   */
  async obd(cmd: string, expectPrefix: string): Promise<number[]> {
    return this.exclusive(() => this.obdUnlocked(cmd, expectPrefix));
  }

  private async obdUnlocked(cmd: string, expectPrefix: string): Promise<number[]> {
    await this.ensureInit();
    const lines = await this.lines(cmd);
    // Reassemble hex. In multi-frame (ISO-TP) responses the adapter prints a
    // bare length line ("014") followed by "0: …", "1: …" frame lines — drop
    // the length line, strip the frame indices, and concatenate the rest.
    const multiFrame = lines.some(l => /^[0-9A-F]{1,2}:/i.test(l));
    let hex = "";
    if (multiFrame) {
      const frames = lines.filter(l => /^[0-9A-F]{1,2}:/i.test(l));
      const lengths = lines.filter(l => /^[0-9A-F]{3}$/i.test(l));
      if (lengths.length !== 1 || frames.length + lengths.length !== lines.length) {
        throw new Error(`Ambiguous multi-frame response to "${cmd}"`);
      }
      for (const [i, line] of frames.entries()) {
        const match = /^([0-9A-F]{1,2}):\s*([0-9A-F\s]+)$/i.exec(line);
        if (!match || parseInt(match[1], 16) !== i) throw new Error(`Invalid frame sequence for "${cmd}"`);
        hex += match[2].replace(/\s/g, "").toUpperCase();
      }
      if (hex.length !== parseInt(lengths[0], 16) * 2) throw new Error(`Incomplete multi-frame response to "${cmd}"`);
    } else {
      const responses = lines.filter(l => /^[0-9A-F\s]+$/i.test(l));
      if (responses.length === 1) hex = compact(responses[0]);
      else hex = await this.joinLegacyLines(cmd, expectPrefix.toUpperCase(), lines);
    }
    if (hex.length % 2 || !hex.startsWith(expectPrefix.toUpperCase())) {
      throw new Error(`Unexpected response to "${cmd}": ${lines.join(" | ") || "(empty)"}`);
    }
    const payload = hex.slice(expectPrefix.length);
    const bytes: number[] = [];
    for (let i = 0; i + 2 <= payload.length; i += 2) {
      bytes.push(parseInt(payload.slice(i, i + 2), 16));
    }
    return bytes;
  }

  /**
   * The older protocols (J1850, ISO 9141-2, ISO 14230-4) carry at most seven data bytes per line, so a longer
   * answer takes several full lines. Two control modules answering look much the same, so the lines are joined
   * only when they are known to come from one module; anything else throws.
   */
  private async joinLegacyLines(cmd: string, prefix: string, raw: string[]): Promise<string> {
    const lines = raw.map(compact);
    const fullLines = lines.length > 1 && lines.every(l => /^[0-9A-F]{14}$/.test(l) && l.startsWith(prefix));
    // Mode 09 numbers its lines from 01: a second module's answer or a lost line breaks the numbering.
    if (fullLines && cmd.startsWith("09") && lines.every((l, i) => parseInt(l.slice(4, 6), 16) === i + 1)) {
      return prefix + lines.map(l => l.slice(6)).join("");
    }
    if (!fullLines || !CODE_REQUESTS.includes(cmd)) throw new Error(`Ambiguous or invalid response to "${cmd}": ${raw.join(" | ")}`);
    // Trouble codes have no numbering, so read them once more with headers: three header bytes (the third is the
    // sender), the same seven data bytes, one checksum byte. No data now is a changed answer, not a missing one.
    const headered = (await this.headersOn(send => send(cmd)).catch(err => {
      if (err instanceof NoDataError) return [];
      throw err;
    })).map(compact);
    const complete = headered.every(l => l.length === 22);
    const senders = new Set(headered.map(l => l.slice(4, 6)));
    if (complete && senders.size > 1) {
      throw new Error(`Ambiguous response to "${cmd}": ${senders.size} control modules answered (${[...senders].join(", ")}); their codes are not combined`);
    }
    if (!complete || headered.map(l => l.slice(6, 20)).join() !== lines.join()) {
      throw new Error(`Ambiguous response to "${cmd}": a second read with headers did not match (${lines.join(" | ")}, then ${headered.join(" | ") || "no data"})`);
    }
    return prefix + lines.map(l => l.slice(prefix.length)).join("");
  }

  async close(): Promise<void> {
    await this.transport.close();
    this.initialized = false;
  }

  /**
   * Close the connection and open it again, then initialize the adapter as at
   * start-up (ATZ …). For an adapter that stopped answering or was unplugged
   * and plugged back in. Nothing is sent to the vehicle.
   */
  async reconnect(): Promise<string> {
    return this.exclusive(async () => {
      await this.transport.close();
      this.initialized = false;
      return this.init();
    });
  }
}

/** Split a raw adapter response into trimmed, useful lines (echo, status text and noise removed). */
function clean(raw: string): string[] {
  return raw
    .split(/[\r\n]+/)
    .map(l => l.trim().replace(STATUS_TEXT, ""))
    .filter(l => l.length > 0 && !/^AT/i.test(l));
}

const compact = (line: string) => line.replace(/\s/g, "").toUpperCase();
