import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { buildServer } from '../dist/server.js';
import { ENGINE, GEARBOX, carWith, codeBytes, says } from './car-fakes.mjs';

// One answer of a simulated car arrives damaged, in every way we could think of, always with the same random numbers.
// A tool may then read again, leave a value out or report an error, but it must never give a wrong value.

const frame = code => ({ '020200': `420200${codeBytes([code])}`, '020400': '420400B5', '020500': '4205007E', '020C00': '420C002FA8', '020D00': '420D005C' });
const live = { ...ENGINE, '0110': '41100120', '0111': '411126', '0142': '41423778' };
const engine = (codes, can = true) => ({ ...live, ...(codes.length ? frame(codes[0]) : {}), ...says({ stored: codes, pending: codes.length ? ['P0455'] : [], ...(can ? { permanent: codes.slice(0, 1) } : {}), can }) });
const gearbox = (can = true) => ({ ...GEARBOX, ...says({ stored: ['P0730', 'P0741'], pending: ['P0700'], ...(can ? { permanent: ['P0730'] } : {}), light: false, can, monitors: '000000' }) });
const CARS = {
  'CAN, two codes': { '7E8': engine(['P0420', 'P0171']) },
  'CAN, seven codes': { '7E8': engine(['P0301', 'P0302', 'P0171', 'P0420', 'C0035', 'B1000', 'U0100']) },
  'CAN, no codes, but the gearbox has some': { '7E8': engine([]), '7E9': gearbox() },
  'CAN with 29-bit addresses, three modules': { '18DAF110': engine(['P0420']), '18DAF11E': gearbox(), '18DAF128': says({ permanent: [] }) },
  'an older protocol, five codes': { 10: engine(['P0420', 'P0171', 'P0301', 'P0302', 'P0128'], false) },
  'an older protocol, no codes, but the gearbox has some': { 10: engine([], false), 18: gearbox(false) },
};
const TOOLS = { read_dtcs: {}, read_permanent_dtcs: {}, read_readiness: {}, read_freeze_frame: {}, read_live_data: { pids: ['rpm', 'coolant_temp', 'vehicle_speed', 'module_voltage'] }, read_supported_pids: {}, read_diagnostic_report: {} };

const REMARKS = ['<DATA ERROR', '<RX ERROR', 'BUFFER FULL', 'CAN ERROR', 'BUS ERROR', 'NO DATA', 'STOPPED', 'UNABLE TO CONNECT', 'SEARCHING...', 'BUS INIT: OK', '?', 'ACT ALERT', 'LV RESET', 'ERR94', 'OK', 'ELM327 v1.5'];
const cut = (text, from, length) => text.slice(0, from) + text.slice(from + length);
const inLines = change => (text, any) => { const lines = text.split('\r'); change(lines, any, any(Math.max(1, lines.length - 2))); return lines.join('\r'); };
/** `any(n)` is a random whole number below n. */
const DAMAGE = {
  'a character is lost': (text, any) => cut(text, any(text.length), 1),
  'two characters are lost': (text, any) => cut(text, any(text.length), 2),
  'a piece is lost': (text, any) => cut(text, any(text.length), 1 + any(24)),
  'a Bluetooth packet is lost': (text, any) => cut(text, 20 * any(Math.ceil(text.length / 20)), 20),
  'the beginning is lost': (text, any) => text.slice(any(text.length)),
  'the end is lost': (text, any) => text.slice(0, any(text.length)),
  'a line is lost': inLines((lines, any, i) => lines.splice(i, 1)),
  'a line comes twice': inLines((lines, any, i) => lines.splice(i, 0, lines[i])),
  'two lines change places': inLines((lines, any, i) => { const j = any(Math.max(1, lines.length - 2)); [lines[i], lines[j]] = [lines[j], lines[i]]; }),
  'a line end is lost': inLines((lines, any, i) => lines.splice(i, 2, lines[i] + (lines[i + 1] ?? ''))),
  'a remark stands between': inLines((lines, any, i) => lines.splice(i, 0, REMARKS[any(REMARKS.length)])),
  'a remark is joined to a line': inLines((lines, any, i) => { const remark = REMARKS[any(REMARKS.length)]; lines[i] = any(2) ? lines[i] + remark : remark + lines[i]; }),
  'only a remark arrives': (text, any) => `${REMARKS[any(REMARKS.length)]}\r\r`,
  'noise stands between': (text, any) => { const at = any(text.length); return `${text.slice(0, at)}${String.fromCharCode(...Array.from({ length: 1 + any(3) }, () => 63 + any(190)))}${text.slice(at)}`; },
  'the request is echoed': (text, any, command) => `${command}\r${text}`,
  'nothing arrives': () => '\r\r',
};
/** Random damage meets a certain line only by chance, so this happens to every line of every answer: once, or every time. */
const EACH_LINE = {
  'this line is lost': [(lines, i) => lines.splice(i, 1), ['once']],
  'a character in this line arrives as a foreign one': [(lines, i) => { const at = lines[i].length >> 1; lines[i] = `${lines[i].slice(0, at)}\u00fc${lines[i].slice(at + 1)}`; }, ['once']],
  'this line has a foreign character in front': [(lines, i) => { lines[i] = `\u00fc${lines[i]}`; }, ['once', 'every time']],
};

/** Repeatable random numbers (mulberry32). */
function randomFrom(seed) {
  const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  return n => Math.floor(next() * n);
}

async function read(modules, tool, damage) {
  const car = carWith(modules, { damage });
  const server = buildServer(new Elm327(car, async () => {}), false, { reportDir: null, sleep: async () => {} });
  const client = new Client({ name: 'broken-answers-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const { isError, content } = await client.callTool({ name: tool, arguments: TOOLS[tool] });
    return { isError: isError === true, text: content[0].text, data: JSON.parse(content[0].text) };
  } finally { await client.close(); await server.close(); }
}

/** Times, explanations and errors are no values of the car. */
const NO_VALUE = /_(?:error|note|at)$|(?:^|\.)(?:is_error|error|errors|hint|note|notes|session_report_number|added_for_codes|other_modules)(?:\.|$)/;
function* values(data, path = '') {
  if (Array.isArray(data) && data.every(item => typeof item !== 'object')) yield [path, JSON.stringify([...data].sort())];
  else if (data !== null && typeof data === 'object') for (const [key, item] of Object.entries(data)) yield* values(item, path ? `${path}.${key}` : key);
  else yield [path, JSON.stringify(data)];
}
function wrongValues(right, now) {
  const known = new Map(values(right));
  const all = [...values(now)].filter(([path, value]) => value !== 'null' && value !== known.get(path));
  // When the engine is silent once, another module may stand in for it, but its name has to be there.
  const named = all.filter(([path]) => path.endsWith('.module')).map(([path]) => path.slice(0, -'module'.length));
  return all.filter(([path]) => !NO_VALUE.test(path) && !named.some(place => path.startsWith(place))).map(([path, value]) => `${path}: ${value} instead of ${known.get(path) ?? 'nothing'}`);
}

/** Beside an error stand the modules that could be read, and the AI is told to use them: what they say has to be right, too. */
function wrongBesideError(right, now) {
  const known = new Map((right.modules ?? []).map(module => [module.address, module]));
  const same = (a, b) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);
  return (now.modules ?? []).flatMap(({ address, usual_role, errors = {}, ...said }) => {
    const own = known.get(address) ?? (right.modules ? {} : right); // one module answers for the car, so it had no name
    return Object.entries(said).filter(([key, value]) => value !== null && (key in errors || !same(value, own[key]))).map(([key, value]) => `${address} ${key}: ${JSON.stringify(value)} instead of ${JSON.stringify(own[key])}`);
  });
}
function check(intact, now, story) {
  assert.doesNotMatch(now.text, /TypeError|RangeError|undefined|NaN|\[object|Cannot read/, story);
  assert.deepEqual(now.isError ? wrongBesideError(intact.data, now.data) : wrongValues(intact.data, now.data), [], story);
}

for (const [label, modules] of Object.entries(CARS)) test(`every line of every answer lost or damaged: ${label}`, async () => {
  for (const tool of Object.keys(TOOLS)) {
    const answers = [];
    const intact = await read(modules, tool, (text, command) => { answers.push([command, text.split('\r').filter(Boolean).length]); return text; });
    for (const [kind, [change, times]] of Object.entries(EACH_LINE)) for (const often of times) for (const [target, [request, many]] of answers.entries()) for (let i = 0; i < many; i++) {
      let count = 0;
      const now = await read(modules, tool, (text, command) => {
        const hit = count++ === target || (often === 'every time' && count > target && command === request);
        const lines = text.split('\r');
        if (!hit || i >= lines.length - 2) return text;
        change(lines, i);
        return lines.join('\r');
      });
      check(intact, now, `${tool}, ${kind}, ${often}: line ${i + 1} of answer ${target + 1} (${request})`);
    }
  }
});

for (const [label, modules] of Object.entries(CARS)) test(`damaged answers never lead to a wrong value: ${label}`, async () => {
  for (const tool of Object.keys(TOOLS)) {
    let requests = 0;
    const intact = await read(modules, tool, text => { requests++; return text; });
    for (const [n, [kind, change]] of Object.entries(DAMAGE).entries()) for (const round of [1, 2]) {
      const any = randomFrom(1000 * n + 100 * tool.length + label.length + 7 * round);
      const target = any(requests);
      let [count, story] = [0, ''];
      const now = await read(modules, tool, (text, command) => {
        if (count++ !== target) return text;
        const arrives = change(text, any, command);
        story = `${tool}, ${kind}: ${command} ${JSON.stringify(text)} arrived as ${JSON.stringify(arrives)}`;
        return arrives;
      });
      check(intact, now, story);
    }
  }
});
