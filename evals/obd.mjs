// The chat app of a car owner, for an AI that has only a shell. This is all that the AI may see:
//   node obd.mjs <session> begin | tools | call <tool> '<JSON arguments>' | say | reply
// The text of "say" and "reply" comes from the standard input. The first command starts the app in the background (key/serve.mjs).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

const [session = '', command, ...args] = process.argv.slice(2);
const file = name => fileURLToPath(new URL(name, import.meta.url));
/** One port of this computer for each session. So nothing is left behind, and it works alike on every system. */
const port = 20000 + [...session].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 12000, 0);

async function ask() {
  if (!/^\d+-[\w.]+$/.test(session) || !command) return "Usage: node obd.mjs <session> begin | tools | call <tool> '<JSON arguments>' | say | reply";
  if (/^(say|reply)$/.test(command) && !args.length) args.push(await text(process.stdin));
  const request = { method: 'POST', body: JSON.stringify({ command, args }) };
  for (let tries = 0; tries < 100; tries++) {
    const answer = await fetch(`http://127.0.0.1:${port}/${session}`, request).then(response => response.text(), () => undefined);
    if (answer !== undefined) return answer;
    if (tries === 0) {
      if (existsSync(file(`key/log/${session}.jsonl`))) return 'This conversation is over, or its app was stopped. A new one needs another session name.';
      spawn(process.execPath, [file('key/serve.mjs'), session, String(port)], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  return `The app does not start. This shows why: node ${file('key/serve.mjs')} ${session} ${port}`;
}
console.log(await ask());
