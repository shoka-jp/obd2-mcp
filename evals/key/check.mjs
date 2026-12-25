// Plays every conversation by script, without an AI: do the cars and their owners still do what conversations.mjs says?
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { conversations } from './conversations.mjs';

const file = name => fileURLToPath(new URL(name, import.meta.url));
const failed = [];
for (const [id, { title, prompt, begins = '', play }] of Object.entries(conversations)) {
  const session = `${id}-check`;
  const run = async (...args) => (await promisify(execFile)(process.execPath, [file('../obd.mjs'), session, ...args], { maxBuffer: 1e8 })).stdout;
  rmSync(file(`log/${session}.jsonl`), { force: true });
  try {
    const first = await run('begin');
    assert(first.includes(begins) && first.includes('(picked from the menu') === Boolean(prompt), 'the first message');
    for (const step of play) {
      if (typeof step === 'string') {
        const answer = await run('reply', 'Text of the AI.');
        assert(answer.includes(`The owner answers:\n\n${step}`) || answer.includes(`日本語でお願いします。${step}`), `expected "${step}", but: ${answer}`);
        continue;
      }
      const [tool, args, ...parts] = step;
      let result;
      // Some answers come only after a while, or not every time.
      for (let tries = 0; tries < 8 && !parts.every(part => result?.includes(part)); tries++) {
        if (tries) await new Promise(resolve => setTimeout(resolve, 300));
        result = await run('call', tool, JSON.stringify(args));
      }
      for (const part of parts) assert(result.includes(part), `${tool} does not say ${part}, but: ${result.slice(0, 1500)}`);
    }
    assert.match(await run('reply', 'Text of the AI.'), /the conversation is over/);
    console.log(`ok   ${id} ${title}`);
  } catch (err) {
    failed.push(id);
    console.log(`FAIL ${id} ${title}\n     ${err.message}`);
    await run('stop');
  }
  rmSync(file(`log/${session}.jsonl`), { force: true });
}
console.log(failed.length ? `Failed: ${failed.join(', ')}` : 'All conversations can be played.');
process.exitCode = failed.length ? 1 : 0;
