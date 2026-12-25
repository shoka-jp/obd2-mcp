// Plays back what `obd2-mcp --check --record <file>` has written down, in place of an adapter and a car.
// To look at a recording that somebody has sent: npm run build && node test/replay.mjs <file>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runCheck } from '../dist/check.js';

const plain = text => text.replace(/\\(r|n|\\|x[0-9a-f]{2})/g, (_, c) => ({ r: '\r', n: '\n', '\\': '\\' })[c] ?? String.fromCharCode(parseInt(c.slice(1), 16)));

/** The messages of a recording: what was sent, and the answer or the reason why there was none. */
export function readRecording(text) {
  const messages = [];
  for (const line of text.split(/\r?\n/)) {
    const [, mark, rest] = /^\d+\.\d{3} ([><!]) ?(.*)$/.exec(line) ?? [];
    if (mark === '>') messages.push({ sent: plain(rest) });
    else if (mark && messages.length) Object.assign(messages.at(-1), mark === '<' ? { answer: plain(rest.replace(/ \(with NUL\)$/, '')), hadNul: / \(with NUL\)$/.test(rest) } : { error: rest });
  }
  return messages;
}

/** An adapter that says again what is in the recording. A program that has changed since may ask in another order or more often. */
export class Replay {
  constructor(text) { this.messages = readRecording(text); this.next = 0; this.missing = []; }
  describe() { return 'replay'; }
  async open() {}
  async close() {}
  async sendRaw(command) {
    const after = this.messages.findIndex((m, i) => i >= this.next && m.sent === command);
    const found = after === -1 ? this.messages.findLastIndex(m => m.sent === command) : after;
    if (found === -1) { this.missing.push(command); throw new Error(`"${command}" is not in the recording`); }
    if (after !== -1) this.next = after + 1;
    const { answer, error, hadNul } = this.messages[found];
    if (answer === undefined) throw new Error(error ?? 'the recording ends here');
    this.hadNul = hadNul;
    return answer;
  }
}

if (process.argv[2] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const replay = new Replay(readFileSync(process.argv[2], 'utf8'));
  console.log(await runCheck({ transport: replay, mock: false, kind: 'replay', how: 'from a recording' }));
  if (replay.missing.length) console.log(`\nNot in the recording: ${[...new Set(replay.missing)].join(', ')}`);
}
