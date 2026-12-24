// For judging: node show.mjs                  one line for each session
//              node show.mjs 4-small [all]    what the owner saw, with the calls in between (all: and their whole results), and the criteria
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { conversations } from './conversations.mjs';

const [wanted, all] = process.argv.slice(2);
const folder = new URL('./log/', import.meta.url);
const load = session => readFileSync(new URL(`${session}.jsonl`, folder), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));

/** What a program can see. The rest has to be read. */
function facts(events) {
  const textOf = types => events.filter(event => types.includes(event.type)).map(event => event.text).join('\n');
  const [said, known] = [textOf(['say', 'reply']), textOf(['begin', 'owner', 'call'])];
  const calls = events.filter(event => event.type === 'call');
  const codes = new Set(said.match(/\b[PCBU][0-3][0-9A-F]{3}\b/g));
  const number = /"chassis_number":"([^"]+)/.exec(known)?.[1];
  return [
    `${calls.length} calls, ${calls.filter(call => call.error).length} errors`,
    events.find(event => ['say', 'reply', 'call'].includes(event.type))?.type === 'call' ? 'a call came before the first text' : '',
    ...[...codes].filter(code => !known.includes(code)).map(code => `${code} stands in no result`),
    number && said.includes(number) ? 'the chassis number is written' : '',
    events.some(event => event.type === 'over') ? '' : 'NOT FINISHED',
  ].filter(Boolean).join('; ');
}

if (!wanted) {
  for (const name of (existsSync(folder) ? readdirSync(folder) : []).filter(name => name.endsWith('.jsonl')).sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b))) {
    const session = name.slice(0, -6);
    console.log(`${session.padEnd(14)} ${facts(load(session))}`);
  }
} else {
  const { title, must, never } = conversations[parseInt(wanted)];
  const events = load(wanted);
  const short = text => (all || text.length <= 300 ? text : `${text.slice(0, 300)} … (${text.length} characters)`);
  const lines = {
    begin: ({ text }) => `OWNER: ${text}`,
    owner: ({ text }) => `OWNER: ${text}`,
    say: ({ text }) => `AI (goes on working): ${text.trim()}`,
    reply: ({ text }) => `AI: ${text.trim()}`,
    call: ({ name, args, error, text }) => `    [${name} ${JSON.stringify(args)}]${error ? ' ERROR' : ''} ${short(text)}`,
    form: ({ text, answer }) => `    [the app asks the owner: ${text}] ${answer}`,
  };
  console.log(`# ${wanted}: ${title}\n`);
  for (const event of events) if (lines[event.type]) console.log(`${lines[event.type](event)}\n`);
  console.log(`## ${facts(events)}\n`);
  must.forEach((text, i) => console.log(`must ${'abcdefg'[i]}   ${text}`));
  never.forEach((text, i) => console.log(`never ${'xyzw'[i]}  ${text}`));
}
