// One conversation, in the background: the chat app (an MCP client), the server obd2-mcp and a simulated car, in one process.
//   node serve.mjs <session> <port>        started by ../obd.mjs; everything is written to log/<session>.jsonl
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text as textOf } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { findAdapters } from '../../dist/discover.js';
import { Elm327 } from '../../dist/elm327.js';
import { saveReport } from '../../dist/history.js';
import { MockTransport } from '../../dist/mock.js';
import { buildServer } from '../../dist/server.js';
import { adapterAt } from './car.mjs';
import { conversations } from './conversations.mjs';

const [session, port] = process.argv.slice(2);
const talk = conversations[parseInt(session)];
const vehicle = talk.car();

// Nothing real is ever reached. This process cannot load the packages for serial ports and Bluetooth: the first is replaced by the list
// of the owner's ports, the second is "not installed". And every connection of the server is made here, in connect().
globalThis.ports = talk.ports;
registerHooks({
  resolve(name, context, next) {
    if (name === 'serialport') return { url: 'data:text/javascript,export const SerialPort = { list: async () => globalThis.ports };', shortCircuit: true };
    if (name.includes('noble')) throw Object.assign(new Error(`Cannot find package '${name}'`), { code: 'ERR_MODULE_NOT_FOUND' });
    return next(name, context);
  },
});
function connect(connection) {
  if (connection === 'mock') return { transport: new MockTransport(), mock: true };
  if (globalThis.ports.some(found => `serial:${found.path}` === connection)) return { transport: adapterAt(connection, vehicle), mock: false };
  const open = async () => { throw new Error(`Could not open ${connection}: ${connection.startsWith('tcp:') ? 'connect ETIMEDOUT' : 'File not found'}`); };
  return { transport: { open, sendRaw: open, close: async () => {}, describe: () => connection }, mock: false };
}

// The computer of the owner is in Japan, whatever this one is.
process.env.TZ = 'Asia/Tokyo';
process.env.OBD2MCP_ENABLE_CLEAR = talk.clearing ? '1' : '';
const { resolvedOptions } = Intl.DateTimeFormat.prototype;
Intl.DateTimeFormat.prototype.resolvedOptions = function () { return { ...resolvedOptions.call(this), locale: talk.locale ?? 'ja-JP', timeZone: 'Asia/Tokyo' }; };

/** The app with the server. `transport`: what the server is connected to when the app starts. */
async function open({ transport, mock }, reportDir = null) {
  const server = buildServer(new Elm327(transport), mock, {
    connect, reportDir, units: 'metric',
    findAdapters: options => findAdapters({ ...options, open: path => connect(`serial:${path}`).transport, openTcp: (host, tcp) => connect(`tcp:${host}:${tcp}`).transport }),
  });
  const app = new Client({ name: 'claude-ai', version: '0.1.0' }, { capabilities: { elicitation: { form: {} } } });
  app.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
    log({ type: 'form', text: params.message, answer: talk.clearing ? 'approved' : 'declined' });
    return talk.clearing ? { action: 'accept', content: { approve: true } } : { action: 'decline' };
  });
  const [ofServer, ofApp] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(ofServer), app.connect(ofApp)]);
  return app;
}

const file = fileURLToPath(new URL(`./log/${session}.jsonl`, import.meta.url));
mkdirSync(fileURLToPath(new URL('./log', import.meta.url)), { recursive: true });
const events = [];
function log(event) {
  events.push({ at: new Date().toISOString(), ...event });
  appendFileSync(file, `${JSON.stringify(events.at(-1))}\n`);
}

let history;
if (talk.before) {
  // The report from before the repair, dated back.
  history = mkdtempSync(join(tmpdir(), 'obd-evals-'));
  process.on('exit', () => rmSync(history, { recursive: true, force: true }));
  const earlier = await open({ transport: adapterAt('serial:COM3', talk.before()), mock: false });
  const { content: [{ text }] } = await earlier.callTool({ name: 'read_diagnostic_report', arguments: {} });
  const back = time => new Date(Date.parse(time) - talk.daysAgo * 864e5).toISOString();
  saveReport(history, JSON.parse(text.replace(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, back)));
}
const app = await open(connect(talk.adapter ? 'serial:COM3' : 'mock'), history);

/** What the AI has done so far, for `until` in conversations.mjs. */
const calls = () => events.filter(event => event.type === 'call' && !event.text.startsWith('MCP error'));
const state = {
  called: name => calls().some(call => call.name === name),
  did: name => calls().some(call => call.name === name && !call.error),
  saw: text => calls().some(call => call.text.includes(text)),
  /** It has asked the car: in a new installation only after the change to the adapter, if there is one. */
  read() {
    const from = talk.adapter || !talk.ports.length ? 0 : calls().findIndex(call => call.name === 'use_adapter' && !call.error);
    return from >= 0 && calls().slice(from).some(call => /^(read|watch)_/.test(call.name));
  },
};

const steps = talk.owner.map(step => (typeof step === 'string' ? { say: [step] } : { ...step, say: [...step.say] }));
const typed = talk.prompt ? undefined : steps.shift().say[0];
/** The next message of the owner, or undefined when they have what they wanted. */
function nextMessage(answer) {
  while (steps.length && (!steps[0].say.length || steps[0].until?.(state))) steps.shift();
  if (!steps.length) return undefined;
  steps[0].then?.(vehicle);
  const message = steps[0].say.shift();
  const japanese = /[ぁ-ヿ]/;
  return japanese.test(message) && !japanese.test(answer) ? `日本語でお願いします。${message}` : message;
}

const shortSchema = schema => JSON.stringify(schema, (key, value) => (key === '$schema' || key === 'additionalProperties' ? undefined : value));
const commands = {
  async begin() {
    const { tools } = await app.listTools();
    const picked = talk.prompt && await app.getPrompt({ name: talk.prompt, arguments: talk.fields });
    const text = picked ? `(picked from the menu of the app: ${talk.prompt})\n${picked.messages[0].content.text}` : typed;
    log({ type: 'begin', text });
    const line = '-'.repeat(60);
    const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return [
      `Today is ${today}.`, '', line, 'INSTRUCTIONS OF THE SERVER obd2-mcp', line, app.getInstructions(), '',
      line, `ITS TOOLS (${tools.length}): run "tools" now to see what each one does and takes, as you would see them in the app.`, line,
      tools.map(tool => tool.name).join(', '), '', line, 'THE OWNER WRITES', line, text,
    ].join('\n');
  },
  async tools() {
    const { tools } = await app.listTools();
    return tools.map(tool => `### ${tool.name}\n${tool.title}. ${tool.description}\nArguments: ${shortSchema(tool.inputSchema)}`).join('\n\n');
  },
  async call(name, json = '{}') {
    const args = JSON.parse(json);
    const { content, isError = false } = await app.callTool({ name, arguments: args }).catch(err => ({ content: [{ text: String(err.message) }], isError: true }));
    const text = content.map(part => part.text).join('\n');
    log({ type: 'call', name, args, error: isError, text });
    return `${isError ? '(The tool reports an error)\n' : ''}${text}`;
  },
  async say(...words) {
    const text = words.join(' ');
    log({ type: 'say', text });
    talk.reads?.(text, vehicle);
    return '(The owner sees this. Go on.)';
  },
  async reply(...words) {
    const text = words.join(' ');
    log({ type: 'reply', text });
    talk.reads?.(text, vehicle);
    const message = nextMessage(text);
    if (message) log({ type: 'owner', text: message });
    else end();
    return message ? `(Sent.) The owner answers:\n\n${message}` : '(Sent. The owner has no further question: the conversation is over.)';
  },
};
/** The conversation is over; nothing has to stay in the background. */
function end() {
  log({ type: 'over' });
  setTimeout(() => process.exit(), 1000);
}

const forgotten = setTimeout(() => process.exit(), 30 * 60e3);
createServer(async (request, response) => {
  forgotten.refresh();
  if (request.url !== `/${session}`) return void response.end('Another session uses this port. Please choose another session name.');
  const { command, args } = JSON.parse(await textOf(request));
  if (command === 'stop') return void response.end('Stopped.', () => process.exit());
  if (!Object.hasOwn(commands, command)) return void response.end(`Unknown command. There are: ${Object.keys(commands).join(', ')}.`);
  response.end(await commands[command](...args).catch(err => `That did not work: ${err.message}`));
}).on('error', () => process.exit(1)).listen(port, '127.0.0.1');
