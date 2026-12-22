import type { Transport } from "./transport.js";

export class NoDataError extends Error {
  constructor(cmd: string) {
    super(`Vehicle returned NO DATA for "${cmd}" (parameter not supported, or ignition off)`);
  }
}

const FATAL_PATTERNS = ["UNABLE TO CONNECT", "CAN ERROR", "BUS INIT", "BUS ERROR", "STOPPED", "DATA ERROR"];

/** ELM327 session: initialization, command hygiene, and OBD response parsing. */
export class Elm327 {
  private initialized = false;
  private initializing: Promise<string> | null = null;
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
    });
  }

  /** Send a command and return its cleaned lines; NO DATA and adapter errors throw. */
  private async lines(cmd: string): Promise<string[]> {
    const lines = clean(await this.transport.sendRaw(cmd));
    if (lines.some(l => l.includes("NO DATA"))) {
      if (lines.some(l => !l.includes("NO DATA"))) throw new Error(`Ambiguous response to "${cmd}": NO DATA mixed with other responses`);
      throw new NoDataError(cmd);
    }
    for (const l of lines) {
      for (const p of FATAL_PATTERNS) {
        if (l.includes(p)) throw new Error(`Adapter error for "${cmd}": ${l}`);
      }
    }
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
    const multiFrame = lines.some(l => /^[0-9A-F]:/i.test(l));
    let hex = "";
    if (multiFrame) {
      const frames = lines.filter(l => /^[0-9A-F]:/i.test(l));
      const lengths = lines.filter(l => /^[0-9A-F]{3}$/i.test(l));
      if (lengths.length !== 1 || frames.length + lengths.length !== lines.length) {
        throw new Error(`Ambiguous multi-frame response to "${cmd}"`);
      }
      const length = parseInt(lengths[0], 16) * 2;
      for (const [i, line] of frames.entries()) {
        // The frame number is one hex digit that starts again at 0 after F.
        const match = /^([0-9A-F]):\s*([0-9A-F\s]+)$/i.exec(line);
        if (!match || parseInt(match[1], 16) !== i % 16) throw new Error(`Invalid frame sequence for "${cmd}"`);
        const data = match[2].replace(/\s/g, "").toUpperCase();
        // The adapter prints whole CAN frames: 6 bytes in the first line, 7 in every other. The last one can end with
        // filler that the length line does not count, or right at that length. A line of any other size has lost data;
        // filler must not make up for it, because every later byte would shift and give a wrong code.
        const endsHere = i === frames.length - 1 && hex.length + data.length === length;
        if (data.length !== (i === 0 ? 12 : 14) && !endsHere) throw new Error(`Incomplete multi-frame response to "${cmd}"`);
        hex += data;
      }
      if (hex.length < length || hex.length > length + 12) throw new Error(`Incomplete multi-frame response to "${cmd}"`);
      hex = hex.slice(0, length);
    } else {
      const responses = lines.filter(l => /^[0-9A-F\s]+$/i.test(l));
      if (responses.length !== 1) throw new Error(`Ambiguous or invalid response to "${cmd}": ${lines.join(" | ")}`);
      hex = responses[0].replace(/\s/g, "").toUpperCase();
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

/** Split a raw adapter response into trimmed, useful lines (echo and noise removed). */
function clean(raw: string): string[] {
  return raw
    .split(/[\r\n]+/)
    .map(l => l.trim())
    .filter(l => l.length > 0 && l !== "SEARCHING..." && !/^AT/i.test(l));
}
