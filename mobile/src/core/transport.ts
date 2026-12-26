import type { Transport } from './vendor/transport';

// These are the complete set of commands the phone app may send. In
// particular, Mode 04 (clear codes) and Mode 09 (VIN) are not available.
// Mode 0A only lists permanent codes; it cannot clear them. Mode 02 only
// returns values the vehicle recorded with a code (the freeze frame).
const READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  'ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0', 'ATI',
  '0101', '03', '07', '010C', '0105', '020200', '020C00', '020500',
  '0A', '0121', '0130', '0131', '0100', '0120',
  '010D', '010F', '0106', '0107', '0142', '0140',
  '0104', '0111', '012F', '0146',
  '015C', '011F',
  '010B', '010E', '0110',
  '020D00', '020400',
  '020F00', '020600', '020700',
]);

export function isReadOnlyCommand(command: string): boolean {
  return READ_ONLY_COMMANDS.has(command);
}

export class RestrictedTransport implements Transport {
  private closed = false;
  constructor(private readonly inner: Transport) {}
  open() { return this.closed ? Promise.reject(new Error('Connection closed.')) : this.inner.open(); }
  close() { this.closed = true; return this.inner.close(); }
  describe() { return this.inner.describe(); }
  sendRaw(command: string, timeoutMs?: number) {
    if (this.closed || !isReadOnlyCommand(command)) {
      return Promise.reject(new Error('This app only supports its read-only command set.'));
    }
    return this.inner.sendRaw(command, timeoutMs);
  }
}

/**
 * warning: the warning light is on with a stored code. cleared: codes were
 * cleared shortly before. afterDrive: the cleared car read again after a
 * test drive.
 */
export type DemoScenario = 'warning' | 'cleared' | 'afterDrive';

/** Fictional responses, deliberately separate from the real connection. */
export class DemoTransport implements Transport {
  constructor(private readonly scenario: DemoScenario = 'warning') {}
  describe() { return 'simulated'; }
  async open() {}
  async close() {}
  async sendRaw(command: string): Promise<string> {
    const adapter: Record<string, string> = {
      ATZ: 'ELM327 simulated', ATI: 'ELM327 simulated',
      ATE0: 'OK', ATL0: 'OK', ATS0: 'OK', ATH0: 'OK', ATSP0: 'OK',
      // Support bitmaps: PIDs 01, 04, 05, 06, 07, 0B, 0C, 0D, 0E, 0F, 10, 11, 1F and the next
      // range; then 21, 2F, 30, 31 and the next range; then 42, 46 and 5C.
      '0100': '41 00 9E 3F 80 03', '0120': '41 20 80 03 80 01', '0140': '41 40 44 00 00 10',
      // Parked and idling: 0 km/h, intake air 30 °C, 14.1 V, engine load 25.1 %,
      // throttle 14.9 %, fuel tank 62.0 %, outside air 18 °C, engine oil 85 °C,
      // started 6 min 6 s ago, intake manifold 35 kPa, ignition 12 degrees before
      // top dead centre, air flow 3.20 g/s.
      '010D': '41 0D 00', '010F': '41 0F 46', '0142': '41 42 37 14',
      '0104': '41 04 40', '0111': '41 11 26', '012F': '41 2F 9E', '0146': '41 46 3A',
      '015C': '41 5C 7D', '011F': '41 1F 01 6E',
      '010B': '41 0B 23', '010E': '41 0E 98', '0110': '41 10 01 40',
    };
    // The same fictional car after its codes were cleared: nothing stored, the
    // warning light off and no freeze frame, but the permanent code remains
    // and the catalyst, evaporative system and oxygen sensor monitors have not
    // run again (one warm-up and 12 km since the clear).
    const cleared: Record<string, string> = {
      '0101': '41 01 00 07 E5 25', '03': '43 00', '07': '47 00',
      '010C': '41 0C 0B B0', '0105': '41 05 81', '020200': '42 02 00 00 00',
      '0A': '4A 01 04 20', '0121': '41 21 00 00', '0130': '41 30 01', '0131': '41 31 00 0C',
      // The learned (long-term) fuel correction starts again from zero after a clear.
      '0106': '41 06 82', '0107': '41 07 80',
    };
    // The cleared car after a test drive: the fault is detected again as a
    // pending code, the oxygen sensor monitor has finished, and the counters
    // since the clear have gone up (two warm-ups, 31 km).
    const afterDrive: Record<string, string> = {
      ...cleared, '0101': '41 01 00 07 E5 05', '07': '47 01 04 20', '0130': '41 30 02', '0131': '41 31 00 1F',
      '0106': '41 06 81', '0107': '41 07 82',
    };
    const warning: Record<string, string> = {
      '0101': '41 01 81 07 E5 04', '03': '43 01 04 20', '07': '47 00',
      '010C': '41 0C 0B B0', '0105': '41 05 81',
      '020200': '42 02 00 04 20', '020C00': '42 0C 00 22 88',
      '020500': '42 05 00 80',
      // Recorded while driving: 62 km/h at an engine load of 45.1 %.
      '020D00': '42 0D 00 3E', '020400': '42 04 00 73',
      // Intake air 34 °C, short-term fuel trim +2.3 %, long-term +4.7 %.
      '020F00': '42 0F 00 4A', '020600': '42 06 00 83', '020700': '42 07 00 86',
      '0A': '4A 01 04 20', '0121': '41 21 00 80', '0130': '41 30 12', '0131': '41 31 01 5E',
      '0106': '41 06 81', '0107': '41 07 84',
    };
    const car = this.scenario === 'cleared' ? cleared : this.scenario === 'afterDrive' ? afterDrive : warning;
    return adapter[command] ?? car[command] ?? 'NO DATA';
  }
}

/**
 * Factory addresses of common Wi-Fi adapters, the same ones the server tries
 * (WIFI_ADDRESSES in src/discover.ts). They are examples to start from, not a
 * compatibility list; nothing is connected until the user asks.
 */
export const WIFI_PRESETS = [
  { host: '192.168.0.10', port: 35000, note: 'presetClone' },
  { host: '192.168.0.74', port: 23, note: 'presetObdlink' },
] as const;

export function isPrivateIPv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(part => !/^(0|[1-9]\d{0,2})$/.test(part))) return false;
  const [a, b, c, d] = parts.map(Number);
  if ([a, b, c, d].some(part => part > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
}

export interface SocketLike {
  on(event: 'connect' | 'close', listener: () => void): unknown;
  on(event: 'error', listener: (error: unknown) => void): unknown;
  on(event: 'data', listener: (chunk: unknown) => void): unknown;
  write(data: string): unknown;
  destroy(): unknown;
}
export type SocketFactory = (options: {
  host: string; port: number; connectTimeout: number; interface?: 'wifi';
}) => SocketLike;

/** Prompt-delimited TCP stream with one outstanding command at a time. */
export class WifiTransport implements Transport {
  private socket: SocketLike | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private buffer = '';
  private failed: Error | null = null;
  private waiter: { resolve(value: string): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> } | null = null;
  private rejectOpening: ((error: Error) => void) | null = null;

  constructor(private readonly host: string, private readonly port: number,
    private readonly createSocket: SocketFactory, private readonly android: boolean) {}

  describe() { return 'wifi'; }

  open(): Promise<void> {
    if (!isPrivateIPv4(this.host) || !Number.isInteger(this.port) || this.port < 1 || this.port > 65535) {
      return Promise.reject(new Error('Invalid adapter address or port.'));
    }
    if (this.socket || this.failed) return Promise.reject(new Error('Connection cannot be reopened; start again.'));
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => this.fail(new Error('Connection timed out.')), 12000);
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.rejectOpening = null;
        if (error) reject(error); else resolve();
      };
      this.rejectOpening = error => finish(error);
      try {
        const socket = this.createSocket({ host: this.host, port: this.port, connectTimeout: 10000,
          ...(this.android ? { interface: 'wifi' as const } : {}) });
        this.socket = socket;
        socket.on('connect', () => finish());
        socket.on('data', (chunk: unknown) => {
          if (chunk == null || typeof (chunk as { toString?: unknown }).toString !== 'function') {
            return this.fail(new Error('Invalid adapter response.'));
          }
          this.buffer += typeof chunk === 'string' ? chunk : (chunk as { toString(encoding?: string): string }).toString('ascii');
          if (this.buffer.length > 8192) return this.fail(new Error('Adapter response too long.'));
          const end = this.buffer.indexOf('>');
          if (end >= 0 && this.waiter) {
            const waiter = this.waiter;
            this.waiter = null;
            clearTimeout(waiter.timer);
            const response = this.buffer.slice(0, end);
            this.buffer = this.buffer.slice(end + 1);
            waiter.resolve(response);
          }
        });
        socket.on('error', (error: unknown) => this.fail(error instanceof Error ? error : new Error('Connection error.')));
        socket.on('close', () => this.fail(new Error('Connection closed.')));
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error('Connection error.'));
      }
    });
  }

  private fail(error: Error) {
    if (!this.failed) this.failed = error;
    this.rejectOpening?.(this.failed);
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      clearTimeout(waiter.timer);
      waiter.reject(this.failed);
    }
    const socket = this.socket;
    this.socket = null;
    socket?.destroy();
  }

  sendRaw(command: string, timeoutMs = 8000): Promise<string> {
    if (!isReadOnlyCommand(command)) return Promise.reject(new Error('Command not allowed.'));
    const run = () => new Promise<string>((resolve, reject) => {
      if (this.failed || !this.socket) return reject(this.failed ?? new Error('Not connected.'));
      this.buffer = '';
      const timer = setTimeout(() => this.fail(new Error('Adapter response timed out.')), timeoutMs);
      this.waiter = { resolve, reject, timer };
      try { this.socket.write(command + '\r'); }
      catch (error) { this.fail(error instanceof Error ? error : new Error('Write failed.')); }
    });
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async close() {
    this.fail(new Error('Connection closed.'));
    this.socket = null;
  }
}
