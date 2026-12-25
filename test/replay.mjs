// Plays back what `obd2-mcp --check --record <file>`, or the same with --report, has written down, in place of an adapter and a car.
// To look at a recording that somebody has sent: npm run build && node test/replay.mjs <file>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runCheck } from '../dist/check.js';
import { readReport } from '../dist/read-report.js';

const plain = text => text.replace(/\\(r|n|\\|x[0-9a-f]{2})/g, (_, c) => ({ r: '\r', n: '\n', '\\': '\\' })[c] ?? String.fromCharCode(parseInt(c.slice(1), 16)));
/** An answer of the car looks different with headers (ATH1), so it only counts for the same request with the same setting. */
const setting = (command, headers) => (command === 'ATH1' ? true : command === 'ATH0' || command === 'ATZ' ? false : headers);

/** The messages of a recording: what was sent, and after `ms` the answer or the reason why there was none. Nothing was sent when the adapter could not be opened. */
export function readRecording(text) {
  const messages = [];
  let headers = false;
  for (const line of text.split(/\r?\n/)) {
    const [, seconds, mark, rest] = /^(\d+\.\d{3}) ([><!]) ?(.*)$/.exec(line) ?? [];
    if (!mark) continue;
    const at = seconds * 1000;
    if (mark === '>') {
      headers = setting(plain(rest), headers);
      messages.push({ sent: plain(rest), headers, at });
      continue;
    }
    if (!messages.length || messages.at(-1).ms !== undefined) messages.push({ at });
    Object.assign(messages.at(-1), { ms: at - messages.at(-1).at }, mark === '<' ? { answer: plain(rest.replace(/ \(with NUL\)$/, '')), hadNul: / \(with NUL\)$/.test(rest) } : { error: plain(rest) });
  }
  return messages;
}

/** An adapter that says again what is in the recording. A program that has changed since may ask in another order or more often. */
export class Replay {
  constructor(text) { Object.assign(this, { messages: readRecording(text), next: 0, headers: false, passed: 0, missing: [] }); }
  describe() { return 'replay'; }
  async open() {
    const message = this.messages[this.next];
    if (message && message.sent === undefined) { this.next++; this.say(message); }
  }
  async close() {}
  async sendRaw(command) {
    this.headers = setting(command, this.headers);
    const fits = m => m.sent === command && (command.startsWith('AT') || m.headers === this.headers);
    const after = this.messages.findIndex((m, i) => i >= this.next && fits(m));
    const found = after === -1 ? this.messages.findLastIndex(fits) : after;
    if (found === -1) {
      this.missing.push(`${command}${this.headers && !command.startsWith('AT') ? ' with headers' : ''}`);
      throw new Error(`"${command}" is not in the recording`);
    }
    if (after !== -1) this.next = after + 1;
    return this.say(this.messages[found]);
  }
  say({ ms = 0, answer, error = 'the recording ends here', hadNul }) {
    this.passed += ms;
    if (answer === undefined) throw new Error(error);
    this.hadNul = hadNul;
    return answer;
  }
}

/** The check, or the report, with these answers. Its clock runs ahead by the time that each one took, because the program goes by that: after a long search in vain, for example, it sends nothing for a moment. */
export async function play(replay, command = '--check') {
  const target = { transport: replay, mock: false, kind: 'replay', how: 'from a recording' };
  const { now } = performance;
  performance.now = () => now.call(performance) + replay.passed;
  try {
    if (command === '--check') return await runCheck(target, () => performance.now());
    const { text, problem } = await readReport(target, 'en');
    return text ?? problem;
  } finally { performance.now = now; }
}

if (process.argv[2] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = readFileSync(process.argv[2], 'utf8');
  const replay = new Replay(text);
  const [first] = text.split(/\r?\n/);
  console.log(`${await play(replay, / recording of --report /.test(first) ? '--report' : '--check')}\n\nRecorded with: ${first.slice(2)}`);
  if (!/^# end$/m.test(text)) console.log('The recording breaks off: the program was stopped, or could not write any more.');
  if (replay.missing.length) console.log(`Not in the recording, so that the steps with them failed or are incomplete: ${[...new Set(replay.missing)].join(', ')}`);
}
