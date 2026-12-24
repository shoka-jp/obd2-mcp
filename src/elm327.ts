import { needsTime } from "./mode09.js";
import { answerSizes, CAN_SENDER, engineOf, isOlderCodeLine, isPending, isRefusal, listsEngineMonitors, refusing, splitByModule, splitPending, type ModuleAnswer } from "./modules.js";
import { DEFAULT_TIMEOUT, type Transport } from "./transport.js";

export class NoDataError extends Error {
  constructor(cmd: string, from = "Vehicle") {
    super(`${from} returned NO DATA for "${cmd}" (parameter not supported, or ignition off)`);
  }
}

/**
 * The vehicle refused the request as not supported: 7F, the mode, then 11, 12 or 31. Older cars (KWP2000) answer
 * this way where others stay silent, so callers can treat it like no data.
 */
export class NotSupportedError extends NoDataError {
  constructor(cmd: string, answer: string) {
    super(cmd);
    this.message = `The vehicle answered that it does not support "${cmd}" (${answer})`;
  }
}

const FATAL_PATTERNS = ["UNABLE TO CONNECT", "CAN ERROR", "BUS INIT", "BUS ERROR", "BUS BUSY", "FB ERROR", "STOPPED", "DATA ERROR"];

/** Some adapters print their messages without the spaces, as they do with data after ATS0: NODATA. */
const MESSAGES = ["NO DATA", "RX ERROR", ...FATAL_PATTERNS].map(text => ({ text, spelled: new RegExp(text.replaceAll(" ", " ?"), "gi") }));

/**
 * Status text in front of an answer, on its own line or joined to what follows: the protocol search, and a
 * K-line bus initialization that succeeded ("BUS INIT: OK", "BUS INIT: ...OK"), in slightly different spellings.
 * Without "OK" it does not match, so a failed initialization stays an error.
 */
const STATUS_TEXT = /^(?:(?:SEARCHING:?|BUS ?INIT:?[ .]*OK)[ .]*)+/i;

/**
 * Time limit for a request until the vehicle has answered once. The adapter then tries one protocol after
 * another, and each slow K-line initialization takes 2 to 3 seconds (ELM327 data sheet, "Bus Initiation").
 * It stays below the 60 seconds after which MCP clients commonly give up on a tool call.
 */
const SEARCH_TIMEOUT = 30000;

/**
 * For this long after searching in vain, further requests fail at once. Otherwise a tool that reads many values,
 * or several tools called together, would repeat the whole search for each request.
 */
const SEARCH_PAUSE = 1000;

/**
 * For this long after the adapter could not be started, requests fail at once with the same error: one attempt can
 * take 10 s and more. reconnect() and a new connection are not held back, nor is anything after a failure within
 * START_QUICK: that costs only its own request, because the next attempt may work.
 */
const START_PAUSE = 1000;
const START_QUICK = 3000;

/** An adapter answers its own settings within a fraction of a second, also over Bluetooth or WiFi. */
const LATE_ANSWER = 1000;

/** Failures further apart than this, in milliseconds, belong to different questions and do not add up. */
const FAILURE_GAP = 5000;

/**
 * No adapter gets into another car and has that car's answer sooner than this, in milliseconds. One with USB power does
 * not lose its connection on the way, so after a longer pause nothing shows that it is still the same car.
 */
export const SAME_CAR = 10000;

/**
 * A control module that has asked for more time and not answered yet (7F xx 78) misses the next request, or its late answer
 * stands among the others. So the next request waits this long, in milliseconds.
 */
const BUSY_WAIT = 1500;

/**
 * All these waits together, in milliseconds, until the car has had a rest (SAME_CAR). A report is one row of requests. It
 * begins nothing new after 45 s (REPORT_SECONDS), and programs often give up after 60 s.
 */
const BUSY_LIMIT = 6000;

/** Requests for trouble codes: stored, pending and permanent. */
const CODE_REQUESTS = ["03", "07", "0A"];

/** ELM327 session: initialization, command hygiene, and OBD response parsing. */
export class Elm327 {
  private initialized = false;
  private initializing: Promise<string> | null = null;
  /** Another connection has replaced this one: requests that still wait must not open it again. */
  private retired = false;
  /** Until this is true, a request can include a search through all protocols. */
  private vehicleAnswered = false;
  /** Calls at the same time look for the car together (findCar). */
  private finding: Promise<unknown> | null = null;
  /** Time spent on failed requests and searches in a row since the vehicle last answered, and when the last one ended. */
  private unanswered = { ms: 0, ended: 0 };
  private pause: { until: number; text: string } | null = null;
  /** Until when a module may still be busy with the last request, and how long requests may still wait for that. */
  private busy = { until: 0, left: BUSY_LIMIT };
  /** A module of this car has asked for more time. */
  private slow = false;
  private failedStart: { until: number; error: unknown } | null = null;
  /**
   * Headers stay on, because they name the sender: several control modules have answered one request, or the only one has
   * asked for more time. Then its next 7F xx 78 has a name, and no request has to be sent twice for that.
   */
  private several = false;
  /** The adapter accepts ATH1 but shows no headers, so several answers cannot be told apart. */
  private nameless = false;
  /** The modules seen with headers on, each with the requests that it has answered. */
  private seen = new Map<string, Set<string>>();
  /** Modules whose own list of PIDs (0100) has no 0101: they keep no status and no codes. */
  private codeless = new Set<string>();
  /** Modules that were asked for their status (0101) twice in a row and have never given one. */
  private mute = new Set<string>();
  /** Which module of an older car has refused which request ("18 03"). It is not in the answers, but that is not silence. */
  private refusals = new Set<string>();
  /**
   * What modules have said to 0101: whether they list monitors that only an engine has. Undefined until it has been asked
   * for, and again after a pause: in another car the same address can be that of another module.
   */
  private engineMonitors: Map<string, boolean> | undefined;
  /** When the car last answered. */
  private answered = 0;
  /** Goes up when it answers after a pause in which the adapter can have gone to another car. */
  cars = 0;
  /** Those that fill up short CAN frames: a shorter one from them has lost something. */
  private padded = new Set<string>();
  /** The car has filled up a line of trouble codes with zeros, as the older protocols demand. It does so with every line. */
  private fillsLines = false;
  /** This car or adapter prints lines of other sizes, for example CAN frames without filler, so they are no sign of lost data. */
  private ownSizes = false;
  /** Who has said anything to 0101 when it was last read with headers, also if it could not be used. */
  private there: string[] = [];
  /** How many have answered the last 0101, which is read right before codes are cleared, if not all of them have got a name. */
  private unnamed = 0;
  /** Serializes requests, so a headers-on section (withHeaders) never interleaves with another request. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private transport: Transport, private sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {}

  describe(): string {
    return this.transport.describe();
  }

  /** The connection was opened, or is being opened, and not closed since, also when the adapter stopped answering. */
  get inUse(): boolean {
    return this.initialized || this.initializing !== null;
  }

  /**
   * The control modules that report trouble codes, once it is known that the car has several modules; empty before. The
   * engine is one of them also when it has only answered other requests: no other module can say that there are no codes.
   */
  get modules(): string[] {
    if (this.seen.size < 2) return [];
    const engine = engineOf([...this.seen.keys()]);
    return [...this.seen].filter(([module, answered]) => module === engine || ["0101", ...CODE_REQUESTS].some(cmd => answered.has(cmd))).map(([module]) => module).sort();
  }

  async init(): Promise<string> {
    if (this.retired) throw new Error("Adapter connection closed"); // also for a reconnect() that was still waiting
    if (this.initializing) return this.initializing;
    this.initializing = (async () => {
      const begun = performance.now();
      try {
        await this.transport.open();
        const identity = clean(await this.transport.sendRaw("ATZ", 12000)).join(" ");
        for (const cmd of ["ATE0", "ATL0", "ATS0", "ATH0", "ATSP0"]) {
          const response = clean((await this.transport.sendRaw(cmd)).replace("ATE0", "")); // echo and OK can be one line
          // Echo, line feeds and spaces only change how an answer looks, and it is understood either way. So an adapter
          // need not know these three (ATS0 came with ELM327 v1.3). But with headers no answer can be read, and without
          // the automatic protocol search the car may not be found.
          const accepted = response.includes("OK") || (/^AT[ELS]0$/.test(cmd) && response.includes("?"));
          if (!accepted) throw new Error(`Adapter rejected ${cmd}: ${response.join(" | ")}`);
          // "?" can also be the late answer to an earlier command, and then every answer would belong to the command before it.
          // After a pause nothing is late any more: what arrives until then is dropped by the next command.
          if (!response.includes("OK")) await new Promise(resolve => setTimeout(resolve, LATE_ANSWER));
        }
        this.initialized = true;
        this.vehicleAnswered = false;
        this.unanswered.ms = 0;
        this.pause = null;
        this.busy = { until: 0, left: BUSY_LIMIT };
        this.failedStart = null;
        this.several = this.nameless = this.fillsLines = this.ownSizes = this.slow = false;
        this.seen.clear();
        this.there = [];
        this.unnamed = 0;
        this.refusals.clear();
        this.codeless.clear();
        this.mute.clear();
        this.engineMonitors = undefined;
        this.padded.clear();
        return identity;
      } catch (err) {
        await this.transport.close();
        if (performance.now() - begun > START_QUICK) this.failedStart = { until: performance.now() + START_PAUSE, error: err };
        throw err;
      }
    })();
    try { return await this.initializing; } finally { this.initializing = null; }
  }

  private async ensureInit(): Promise<void> {
    if (this.retired) throw new Error("Adapter connection closed");
    if (this.initialized) return;
    if (this.failedStart && performance.now() < this.failedStart.until) throw this.failedStart.error;
    await this.init();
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
      return (await this.setting(cmd)).join(" ");
    });
  }

  /**
   * Run fn with message headers shown (ATH1), so answers from several control
   * modules can be told apart. fn gets a send function that returns the cleaned
   * response lines (NO DATA and adapter errors throw as in obd()). Headers are
   * turned off again afterwards, unless the car has several modules; if that
   * fails, the session is closed so that the next request re-initializes the
   * adapter instead of misreading headers.
   */
  async withHeaders<T>(fn: (send: (cmd: string) => Promise<string[]>) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      await this.ensureInit();
      return this.headersOn(fn);
    });
  }

  private async headersOn<T>(fn: (send: (cmd: string) => Promise<string[]>) => Promise<T>): Promise<T> {
    try {
      const on = clean(await this.transport.sendRaw("ATH1"));
      if (!on.includes("OK")) throw new Error(`Adapter rejected ATH1: ${on.join(" | ")}`);
      return await fn(async cmd => splitPending(await this.wholeLines(cmd, true), cmd).lines);
    } finally {
      // Also after an answer other than OK: perhaps only that was damaged on the way, and the headers are on.
      let restored = this.several;
      try {
        restored ||= clean(await this.transport.sendRaw("ATH0")).includes("OK");
      } catch {
        restored = false;
      }
      if (!restored) await this.close();
    }
  }

  /**
   * Send an AT command and return its cleaned lines. Two characters less make 14V of 12.4V, so an answer with a NUL byte is
   * marked, and whoever needs the value finds it unreadable. Only the name may have one.
   */
  private async setting(cmd: string): Promise<string[]> {
    const lines = clean(await this.transport.sendRaw(cmd));
    return this.transport.hadNul && cmd !== "ATI" ? [...lines, "(NUL byte)"] : lines;
  }

  /** Send a command and return its cleaned lines; NO DATA and adapter errors throw. */
  private async lines(cmd: string): Promise<string[]> {
    const lines = /^AT/i.test(cmd) ? await this.setting(cmd) : await this.askVehicle(cmd);
    // Live data, freeze frames and the VIN have a fixed length, which shows whether something is missing. Lists do not, and
    // neither does 0101 (the warning light) or anything else that several modules answer: the NUL can stand for the line of
    // one of them, or join two lines into one.
    if (this.transport.hadNul && (this.several || cmd === "0101" || /^0(?![12]|902$)/.test(cmd))) throw new Error(`Incomplete response to "${cmd}": a part of the answer may be missing (NUL byte)`);
    if (lines.some(l => l.includes("NO DATA"))) {
      if (lines.some(l => !l.includes("NO DATA"))) throw new Error(`Ambiguous response to "${cmd}": NO DATA mixed with other responses`);
      throw new NoDataError(cmd);
    }
    const failure = lines.find(isFailure);
    if (failure !== undefined) throw new Error(`Adapter error for "${cmd}": ${failure}`);
    return lines;
  }

  /**
   * lines(), read once more if a line does not have the size of a whole one. Lost data often shows in nothing else: in a
   * CAN frame filler takes its place (P0171 became C3103), and two lines without the line end between them look like one
   * longer list. When the second answer is the same, these are the sizes of this car or adapter, and later answers are not
   * read twice for that.
   */
  private async wholeLines(cmd: string, headers = false): Promise<string[]> {
    const lines = await this.lines(cmd);
    if (cmd === "04" || /^AT/i.test(cmd)) return lines; // the request to clear codes is never sent twice
    const whole = (line: string) => hasWholeSize(line, cmd, headers, this.fillsLines);
    const [plain, answer] = [lines.map(compact), `4${cmd[1]}`];
    this.fillsLines ||= plain.some(l => isOlderCodeLine(l, answer) && l.endsWith("0000"));
    // Several answers without headers are read again in any case (see askCar).
    const several = !headers && plain.filter(l => /^0[0-9A-F]{2}$/.test(l) || (CODE_REQUESTS.includes(cmd) && l.startsWith(answer))).length > 1;
    if (this.ownSizes || several || lines.every(whole)) return lines;
    if (headers) await this.transport.sendRaw("ATH1"); // the chip may have restarted with its defaults (see askVehicle)
    const second = await this.lines(cmd).catch((err): string[] => {
      if (err instanceof NoDataError) return [];
      throw err;
    });
    // The second answer has to have as many lines and the same whole ones, apart from remarks of the adapter. Lines that
    // should have an address and all have none are those of a restarted chip: there is nothing to compare.
    const data = headers && !plain.some(l => CAN_SENDER.test(l)) ? [] : lines.filter(l => /^[0-9A-F:\s]+$/i.test(l));
    // What is left of a damaged line has to be found in the second answer: two lines without the line end between them can be
    // those of two modules, and one of the two can be silent this time.
    const text = second.map(compact).join("");
    const repaired = second.length >= Math.max(data.length, 1) && second.every(whole) && data.every(l => (whole(l) ? second.includes(l) : isPartOf(compact(l), text)));
    const same = sorted(second) === sorted(lines);
    // Twice the same line that is too short only for a car that fills up its lines: this one does not. It is another car.
    if (same && this.fillsLines && lines.every(line => hasWholeSize(line, cmd, headers, false))) this.fillsLines = false;
    else this.ownSizes = same && !data.every(whole);
    if (!same && !repaired) {
      throw new Error(`Incomplete response to "${cmd}": a line is not whole, and a second read did not match (${lines.join(" | ")}, then ${second.join(" | ") || "no data"})`);
    }
    return second;
  }

  /**
   * Send a request to the vehicle and keep track of whether the adapter has found it. One failure costs only its
   * own value. But once requests without an answer have taken longer than a normal request may take, the adapter
   * was searching in vain, and the next requests are not sent for a moment.
   */
  private async askVehicle(cmd: string): Promise<string[]> {
    if (this.pause && performance.now() < this.pause.until) {
      throw new Error(`Adapter error for "${cmd}": ${this.pause.text} (not sent: the adapter has just searched for the vehicle)`);
    }
    const wait = Math.min(this.busy.until - performance.now(), this.busy.left);
    if (wait > 0) {
      this.busy.left -= wait;
      await this.sleep(wait);
    }
    const sent = performance.now();
    const raw = await this.transport.sendRaw(cmd, this.vehicleAnswered ? undefined : SEARCH_TIMEOUT);
    const ms = performance.now() - sent;
    const lines = clean(raw);
    // The adapter repeats the request first when its echo is on again: the chip restarts with its defaults when the
    // voltage drops, for example while the engine is started. No answer ever equals its request.
    if (lines.length > 1 && compact(lines[0]) === cmd) lines.shift();
    const failure = lines.find(isFailure);
    if (failure === undefined && lines.some(l => /^[0-9A-F:\s]+$/i.test(l))) {
      this.vehicleAnswered = true;
      this.unanswered.ms = 0;
      if (performance.now() - this.answered > SAME_CAR) {
        this.engineMonitors = undefined;
        this.cars++;
        this.busy.left = BUSY_LIMIT;
      }
      this.answered = performance.now();
      const { waits, pending } = splitPending(lines, cmd);
      this.slow ||= waits.length > 0;
      if (pending.length > 0) this.busy.until = this.answered + BUSY_WAIT;
      return lines;
    }
    // No answer can simply mean that the vehicle does not support this request. Not so after an adapter error, and
    // not for 0100 and 0101, which every OBD-II vehicle supports.
    const lost = failure !== undefined || /^010[01]$/.test(cmd);
    if (lost || /SEARCHING/i.test(raw) || ms > DEFAULT_TIMEOUT) {
      this.vehicleAnswered = false;
      const before = sent - this.unanswered.ended > FAILURE_GAP ? 0 : this.unanswered.ms;
      this.unanswered = { ms: before + ms, ended: sent + ms };
      // When that is not certain, this search may still have found the vehicle. The next request will show it, so
      // for now only the time before this request counts. When a search with 0100, which every car answers, was in vain,
      // the next request would only repeat it. A K-line that could not be started is another matter: often it starts the next time.
      if ((lost ? this.unanswered.ms : before) > DEFAULT_TIMEOUT || (cmd === "0100" && /UNABLE TO CONNECT/.test(failure ?? ""))) {
        this.pause = { until: performance.now() + SEARCH_PAUSE, text: failure ?? lines.join(" | ") };
        this.unanswered.ms = 0;
      }
    }
    return lines;
  }

  /**
   * Send an OBD request ("03", "0101", "020200"…) and return the payload bytes
   * that follow `expectPrefix` (hex, no spaces) in the reassembled response.
   * When several control modules answer, these are the bytes of the engine module.
   */
  async obd(cmd: string, expectPrefix: string): Promise<number[]> {
    return this.engineAnswer(cmd, await this.answers(cmd, expectPrefix)).bytes;
  }

  /**
   * The answer of the engine module. Between others there is no choice: when it is not clear which module is the
   * engine, an answer counts only if no other module gave one. `orOther`: a module that answers alone may also stand
   * in for an engine that has never answered this request; the result names it.
   */
  engineAnswer(cmd: string, answers: ModuleAnswer[], orOther = false): ModuleAnswer {
    const names = answers.flatMap(({ module }) => module ?? []);
    const modules = [...new Set([...this.seen.keys(), ...names])];
    const engine = engineOf(modules) ?? this.engineByMonitors(modules);
    const single = answers.length === 1 ? answers[0] : undefined;
    // One that lists no monitors of an engine does not stand in for one that has not said what it lists (see engineByMonitors).
    const unheard = modules.filter(module => module.length === 2 && !this.engineMonitors?.has(module));
    if (!engine && !orOther && unheard.length > 0 && single?.module && this.engineMonitors?.get(single.module) === false) {
      throw new NoDataError(cmd, `Module ${unheard.join(", ")}, which can be the engine,`);
    }
    const standsIn = !engine || (orOther && !this.seen.get(engine)?.has(cmd));
    // The codes of one module are never passed off as those of the car.
    const own = single || !CODE_REQUESTS.includes(cmd) ? answers.find(({ module }) => module === engine || module === null) : undefined;
    // A damaged line can seem to come from a module that the car does not have. It may be the engine's, so it is not "no data".
    const stray = single?.error !== undefined && !this.seen.has(single.module ?? "");
    const answer = own ?? (standsIn || stray ? single : undefined);
    if (!answer && engine && single) throw new NoDataError(cmd, `Engine module ${engine}`);
    if (!answer) throw new Error(`Ambiguous response to "${cmd}": ${names.length} control modules answered (${names.join(", ")})`);
    if (answer.error) throw new Error(`Invalid response to "${cmd}": ${answer.error}`);
    return answer;
  }

  /**
   * The engine of an older car whose addresses do not show it: the only module that lists monitors of an engine (0101). One
   * that has not said what it lists could be another. On CAN, where addresses have more than two digits, a standard sets
   * them: if none is the engine's, the engine has not answered.
   */
  engineByMonitors(modules = [...this.seen.keys()]): string | undefined {
    const engines = modules.filter(module => this.engineMonitors?.get(module));
    const isClear = engines.length === 1 && modules.every(module => module.length === 2 && this.engineMonitors?.has(module));
    return isClear && !engineOf(modules) ? engines[0] : undefined;
  }

  /**
   * What each control module answers. On most cars only one does; it is asked without headers and stays without a name
   * (module null). When several answer, the same request is repeated once with headers, which name the sender. From
   * then on headers stay on, so that no later request has to be repeated for the names. A module that is silent, or does
   * not support the request, is not in the result; one whose answer cannot be used is there with the reason.
   */
  async answers(cmd: string, prefix: string): Promise<ModuleAnswer[]> {
    return this.exclusive(async () => {
      await this.ensureInit();
      const answers = await (this.several ? this.askModules(cmd, prefix) : cmd === "04" ? this.clear(cmd, prefix) : this.askCar(cmd, prefix));
      if (cmd === "0101") this.unnamed = 0;
      if (cmd === "04" && answers.length < this.unnamed && answers.every(a => !a.error)) throw new Error('Unexpected response to "04": the answer to "0101" before it was not clear, so it is not known whether every control module has confirmed');
      // Codes are read from every module, but any other value has to be that of the engine (see engineByMonitors). When this
      // brings nothing, it is not asked for again with every value.
      if (answers[0]?.module?.length === 2 && /^0[129]/.test(cmd) && !this.engineMonitors && !engineOf([...this.seen.keys()])) {
        this.engineMonitors = new Map();
        await this.askModules("0101", "4101").catch(() => undefined);
      }
      // The only module answers for the car, so its name is left out. Who has confirmed 04 is always told.
      return answers.length === 1 && this.seen.size === 1 && cmd !== "04" ? [{ ...answers[0], module: null }] : answers;
    });
  }

  /**
   * Let the adapter find the car, if the car has not answered yet, with a request that every car answers (0100). An adapter
   * looks for the car with the request that it gets, and a protocol counts as found only when a control module answers. So
   * a car that does not know a request, for example the one for permanent codes, was not found at all. Whether it worked
   * shows in the next request.
   */
  async findCar(): Promise<void> {
    if (this.initialized && this.vehicleAnswered) return;
    this.finding ??= this.answers("0100", "4100").catch(() => undefined).finally(() => { this.finding = null; });
    await this.finding;
  }

  /** The same, but with headers also when only one module answers: its address shows whether the car uses CAN. */
  async withAddresses(cmd: string, prefix: string): Promise<ModuleAnswer[]> {
    return this.withHeaders(async send => splitByModule(await send(cmd), cmd, prefix, this.padded) ?? []);
  }

  /**
   * Who has to confirm that codes were cleared: everyone who was heard, once several control modules have a name; empty before.
   * One that says by itself that it keeps no codes need not know the request.
   */
  get everyModule(): string[] {
    const all = new Set([...this.modules, ...[...this.seen.keys()].filter(module => !this.codeless.has(module)), ...this.there]);
    return this.seen.size > 1 || all.size > 1 ? [...all].sort() : [];
  }

  /** Whether this module has said that it does not support the request. */
  refuses(module: string | null, cmd: string): boolean {
    return this.refusals.has(`${module} ${cmd}`);
  }

  /** On CAN, a line that has lost four characters of a long address looks like one of an older car, from a module "03". */
  private isStray(module: string): boolean {
    return module.length === 2 && [...this.seen.keys()].some(known => known.length > 2);
  }

  /** Remember which modules the car has. One that asks for more time is there as well. */
  private note(cmd: string, answers: ModuleAnswer[], lines: string[]): void {
    for (const module of refusing(lines, cmd)) this.refusals.add(`${module} ${cmd}`);
    for (const { module, bytes, error, pending } of answers) {
      if (module === null || (error && !pending) || this.isStray(module)) continue;
      this.seen.set(module, (this.seen.get(module) ?? new Set()).add(cmd));
      if (cmd === "0100" && bytes.length === 4 && !(bytes[0] & 0x80)) this.codeless.add(module);
      if (cmd === "0101" && bytes.length === 4) (this.engineMonitors ??= new Map()).set(module, listsEngineMonitors(bytes));
    }
  }

  private async askModules(cmd: string, prefix: string): Promise<ModuleAnswer[]> {
    let lines = await this.lines(cmd);
    let answers = splitByModule(lines, cmd, prefix, this.padded);
    if (!answers && cmd !== "04") {
      // The chip has restarted with its defaults (see askVehicle), so the headers are off again.
      await this.transport.sendRaw("ATH1");
      lines = await this.lines(cmd);
      answers = splitByModule(lines, cmd, prefix, this.padded);
    } else if (this.isMissing(cmd, lines)) {
      lines = await this.lines(cmd);
      answers = splitByModule(lines, cmd, prefix, this.padded);
      if (cmd === "0101") for (const [module, answered] of this.seen) if (!answered.has(cmd) && !lines.some(l => isFrom(module, l))) this.mute.add(module);
    }
    if (!answers) throw new Error(`Ambiguous response to "${cmd}": the adapter does not name the control modules (${lines.join(" | ")})`);
    if (cmd === "0101") this.there = answers.map(a => a.module!).filter(module => !this.isStray(module));
    if (answers.length === 0) throw new NotSupportedError(cmd, lines.join(" | "));
    this.note(cmd, answers, lines);
    // On the older protocols nothing shows that a line of a list is missing, and one line can be all that is left of two.
    // So a list with codes is read twice (see askCar). So is everything where isMissing cannot tell that 7F xx 78 was lost.
    const unsure = this.slow && this.seen.size > 1 && ["0101", "020200", ...CODE_REQUESTS].includes(cmd);
    if (unsure || (CODE_REQUESTS.includes(cmd) && answers.some(({ module, bytes }) => module?.length === 2 && bytes.some(byte => byte > 0)))) {
      const second = await this.repeat(cmd);
      const said = (read: string[]) => sorted(splitPending(read, cmd).lines);
      if (said(second) !== said(lines)) throw changed(cmd, lines, second);
    }
    return answers;
  }

  /**
   * Whether a module that reports trouble codes is silent, although it has answered this request before or should answer it.
   * A loss of exactly one line can do that (with 11-bit addresses that is 20 characters, one Bluetooth LE packet): what is
   * left of this module's data then stands behind the address of another one. On the older protocols a module without codes
   * may be silent, but not when it is asked for its status (0101). A module need not know 0A or have a freeze frame: then
   * this is one request too many. One of an older car that never answers 0101 costs that only once in a session. On CAN it
   * is expected all the same, because it can still keep codes: one lost line would hide them without a word. What its own
   * list (0100) says about 0101 does not count: some answer it all the same.
   */
  private isMissing(cmd: string, lines: string[]): boolean {
    return ["0101", "020200", ...CODE_REQUESTS].includes(cmd) && [...this.seen].some(([module, answered]) => {
      const can = module.length > 2;
      // 0100 counts, too: it is all that is known when the session began with another tool than read_dtcs (see findCar).
      const expected = [cmd, "0101", ...(can || !this.mute.has(module) ? ["0100"] : [])].some(request => answered.has(request));
      return (can || cmd === "0101") && expected && !lines.some(l => isFrom(module, l));
    });
  }

  /** The same request once more. No data now is a changed answer, not a missing one. */
  private async repeat(cmd: string): Promise<string[]> {
    return this.lines(cmd).catch(err => {
      if (err instanceof NoDataError) return [];
      throw err;
    });
  }

  /**
   * The request to clear codes is never sent twice, so its answers need their names at once: 44 confirms only what its sender
   * has done, and another module can still be busy (7F 04 78). Without names, only a single 44 is clear.
   */
  private async clear(cmd: string, prefix: string): Promise<ModuleAnswer[]> {
    const lines = await this.headersOn(() => this.lines(cmd)).catch(err => {
      if (/^Adapter rejected ATH1/.test(err.message)) return this.lines(cmd); // nothing has been sent to the car yet
      throw err;
    });
    const answers = splitByModule(lines, cmd, prefix, this.padded);
    if (answers) return answers;
    // The answer is 44 and nothing else. With more behind it, it is the rest of another line, for example of 7F 04 78.
    const bytes = this.payload(cmd, prefix, lines);
    if (bytes.length > 0) throw new Error(`Unexpected response to "${cmd}": ${lines.join(" | ")}`);
    return [{ module: null, bytes }];
  }

  private async askCar(cmd: string, prefix: string): Promise<ModuleAnswer[]> {
    const raw = await this.wholeLines(cmd);
    const first = raw.filter(l => !isPending(l, cmd));
    const asked = raw.length - first.length;
    if (cmd === "0101" && (asked || raw.length > 1)) this.unnamed = Math.max(raw.length, 2); // until this has succeeded
    const asOne = () => [{ module: null, bytes: this.payload(cmd, prefix, raw) }];
    const sizes = answerSizes(first, cmd, prefix);
    // An answer behind 7F xx 78 can be the one of another module, also when only one has answered 0101: one that is busy can
    // have missed that as well.
    if (!(sizes.length > 1 || (asked && first.length)) || this.nameless) return asOne();
    const older = first.some(l => isOlderCodeLine(l, prefix));
    const read = await this.headersOn(async () => {
      const second = await this.repeat(cmd);
      const named = splitByModule(second, cmd, prefix, this.padded);
      const refused = named?.length === 0;
      const answers = named ?? [];
      if (cmd === "0101") {
        this.there = answers.map(a => a.module!);
        if (named && second.length >= raw.length) this.unnamed = 0;
      }
      const good = answers.filter(a => !a.error);
      // Both reads must agree. Lines of trouble codes on the older protocols are not counted or numbered, so they must
      // be the same ones, now with three header bytes and a checksum byte. Other answers must have the same sizes.
      const before = older ? first.map(compact) : sizes.map(String);
      const { lines, waits } = splitPending(second, cmd);
      const now = older ? lines.map(l => compact(l).slice(6, -2)) : good.map(a => String(prefix.length / 2 + a.bytes.length));
      const list = (items: string[]) => sorted(items.filter(l => !isRefusal(l, cmd)));
      // A CAN frame shorter than others that are filled up has probably lost data, and filler stands in its place.
      const whole = this.padded.size === 0 || new Set(lines.map(l => compact(l).length)).size === 1;
      // Headers stay on also when a part has changed, but not when these lines are not understood at all.
      this.several = answers.filter(a => !a.error || a.pending).length > (asked ? 0 : 1) && before.some(item => now.includes(item));
      if (this.several) this.note(cmd, answers, second);
      if (!asked) return { second, answers, refused, agree: whole && list(before) === list(now) };
      // Whoever asked for more time may have answered by now as well. A module that is still busy can be silent, so each 78
      // of the first read has to be accounted for: by one with a name, or by an answer more. Only the value of the engine
      // is enough by itself (see engineAnswer).
      const rest = [...now];
      const again = before.filter(l => !isRefusal(l, cmd)).every(item => rest.includes(item) && rest.splice(rest.indexOf(item), 1));
      const more = Math.max(0, good.length - before.length - good.filter(a => waits.includes(a.module!)).length);
      const engine = cmd !== "0101" && !CODE_REQUESTS.includes(cmd) && good.some(a => a.module === engineOf(answers.map(a => a.module!)));
      return { second, answers, refused, agree: whole && again && (engine || waits.length + more >= asked) };
    }).catch(err => {
      if (/^Adapter rejected ATH1/.test(err.message)) return null;
      throw err;
    });
    if (!read) return asOne(); // throws if there are several answers without names
    const { second, answers, agree, refused } = read;
    if (agree && this.several) return answers;
    if (agree && refused) throw new NotSupportedError(cmd, second.join(" | "));
    // One module: a long list on the older protocols, or it sent the same answer twice, which is an error of its own.
    if (answers.length === 1 && (agree || (!older && answers[0].error))) return [{ module: null, bytes: this.engineAnswer(cmd, answers).bytes }];
    if (!older && answerSizes(second, cmd, prefix).length > (asked ? 0 : 1)) {
      this.nameless = true;
      return asOne();
    }
    if (asked) this.busy.until = performance.now() + BUSY_WAIT; // whoever asked for more time was silent now
    throw changed(cmd, raw, second);
  }

  /** The payload of one answer without headers. Anything that could come from two modules throws. */
  private payload(cmd: string, expectPrefix: string, answer: string[]): number[] {
    // Beside another module's answer, a refusal says nothing about that answer. Clearing codes (04) keeps every line.
    const lines = cmd === "04" ? answer : answer.filter(l => !isRefusal(compact(l), cmd));
    if (answer.length > 0 && lines.length === 0) throw new NotSupportedError(cmd, answer.join(" | "));
    if (splitPending(lines, cmd).pending.length > 0) throw new Error(`Unexpected response to "${cmd}": ${needsTime("the car", cmd)}`);
    // Reassemble hex. In multi-frame (ISO-TP) responses the adapter prints a
    // bare length line ("014") followed by "0: …", "1: …" frame lines — drop
    // the length line, strip the frame indices, and concatenate the rest.
    const multiFrame = lines.some(l => /^[0-9A-F]:/i.test(l));
    let hex = "";
    if (multiFrame) {
      const frames = lines.filter(l => /^[0-9A-F]:/i.test(l));
      const lengths = lines.filter(l => /^[0-9A-F]{3}$/i.test(l));
      if (lengths.length !== 1 || frames.length + lengths.length !== lines.length) {
        // Two lines that begin an answer: two modules, and this adapter does not name them. Reading again does not change that.
        const begins = lines.filter(l => compact(l).replace(/^0:/, "").startsWith(expectPrefix.toUpperCase())).length;
        const why = begins > 1 ? ": more than one answer, and the adapter does not name the control modules" : "";
        throw new Error(`Ambiguous multi-frame response to "${cmd}"${why}`);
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
      const prefix = expectPrefix.toUpperCase();
      const responses = lines.filter(l => /^[0-9A-F\s]+$/i.test(l));
      // Text beside the one valid line can be a second answer that arrived damaged, or a sign that a list was cut.
      // For trouble codes and for clearing them, any text counts. For other requests only text that starts like the
      // answer or is mostly data does, because an adapter may print harmless remarks.
      const text = lines.filter(l => !responses.includes(l));
      const doubtful = cmd === "04" || CODE_REQUESTS.includes(cmd) ? text.length > 0 : text.some(l => compact(l).startsWith(prefix) || isSpoiled(l));
      if (responses.length === 1 && !doubtful) hex = compact(responses[0]);
      else hex = joinNumberedLines(cmd, prefix, lines);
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

  /** Close for good, because another connection takes over. */
  async retire(): Promise<void> {
    this.retired = true;
    await this.close();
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

/**
 * The older protocols (J1850, ISO 9141-2, ISO 14230-4) carry at most seven data bytes per line, so a longer answer
 * takes several full lines. Mode 09 numbers them from 01: a second module's answer or a lost line breaks the
 * numbering. Everything else that has several lines throws, because it could come from two modules.
 */
function joinNumberedLines(cmd: string, prefix: string, raw: string[]): string {
  const lines = raw.map(compact);
  const fullLines = lines.length > 1 && lines.every(l => /^[0-9A-F]{14}$/.test(l) && l.startsWith(prefix));
  if (!fullLines || !cmd.startsWith("09") || !lines.every((l, i) => parseInt(l.slice(4, 6), 16) === i + 1)) {
    throw new Error(`Ambiguous or invalid response to "${cmd}": ${raw.join(" | ")}`);
  }
  return prefix + lines.map(l => l.slice(6)).join("");
}

/** Whether a line with headers comes from this module: its address stands first on CAN, on the older protocols as the third byte. */
const isFrom = (module: string, line: string) => (module.length > 2 ? compact(line).startsWith(module) : compact(line).slice(4, 6) === module);

/** Whether `part` is `text` with some characters missing. */
function isPartOf(part: string, text: string): boolean {
  let found = 0;
  for (const c of text) if (c === part[found]) found++;
  return found === part.length;
}

const sorted = (items: string[]) => [...items].sort().join();

const changed = (cmd: string, first: string[], second: string[]) =>
  new Error(`Ambiguous response to "${cmd}": a second read with headers did not match (${first.map(compact).join(" | ")}, then ${second.map(compact).join(" | ") || "no data"})`);

const isFailure = (line: string) => FATAL_PATTERNS.some(p => line.includes(p));

/** A line of data with other characters in it. Remarks of adapters have fewer hex digits: BUFFER FULL, ELM327 v1.5. */
function isSpoiled(line: string): boolean {
  const plain = compact(line);
  const digits = plain.replace(/[^0-9A-F]/g, "").length;
  return digits >= 6 && digits < plain.length && digits >= plain.length * 0.75 && !/^[0-9A-F]:[0-9A-F]+$/.test(plain);
}

/**
 * Whether a line has the size of a whole one. With headers: eight bytes behind a CAN address; on the older protocols three
 * header bytes in front of the answer. Without headers: six bytes after "0:" and seven after the other frame numbers. A list
 * of trouble codes in one line has at most seven bytes, and always seven when the car fills up its lines (`filled`).
 * Otherwise an even number of bytes is a CAN list, whose second byte is the number of codes that follow.
 */
function hasWholeSize(line: string, cmd: string, headers: boolean, filled: boolean): boolean {
  if (isSpoiled(line)) return false;
  const plain = compact(line);
  const answer = `4${cmd[1]}`;
  const address = CAN_SENDER.exec(plain)?.[0];
  // Only cars with CAN are asked for module information (09) and monitor tests (06) with headers.
  if (headers) return address ? plain.length === address.length + 16 : !/^0[69]/.test(cmd) && (plain.startsWith(answer, 6) || plain.startsWith("7F", 6));
  if (/^[0-9A-F]:/.test(plain)) return plain.length === 16 || (plain.startsWith("0") && plain.length === 14);
  if (CODE_REQUESTS.includes(cmd) && plain.startsWith(answer)) {
    const even = plain.length % 4 === 0;
    return plain.length === 14 || (!filled && (even ? plain.length === 4 + 4 * parseInt(plain.slice(2, 4), 16) : plain.length < 14 && plain.length % 2 === 0));
  }
  return true;
}

/** Split a raw adapter response into trimmed, useful lines (echo, status text and noise removed). */
function clean(raw: string): string[] {
  return raw
    .split(/[\r\n]+/)
    .map(l => MESSAGES.reduce((line, { spelled, text }) => line.replace(spelled, text), l.trim().replace(STATUS_TEXT, "")))
    .filter(l => l.length > 0 && !/^AT/i.test(l));
}

const compact = (line: string) => line.replace(/\s/g, "").toUpperCase();
