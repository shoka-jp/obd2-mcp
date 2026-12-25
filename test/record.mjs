// obd2-mcp --check --record <file>, and playing such a file back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOCK_SCENARIOS, MockTransport } from '../dist/mock.js';
import { runCheck } from '../dist/check.js';
import { RecordingTransport } from '../dist/record.js';
import { carWith, ENGINE, GEARBOX, says } from './car-fakes.mjs';
import { play, readRecording, Replay } from './replay.mjs';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const folder = t => {
  const path = mkdtempSync(join(tmpdir(), 'obd2-record-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
};
const target = transport => ({ transport, mock: false, kind: 'test', how: 'test' });
/** `answer(command, n)` can give or throw something else than the car for the n-th request, or nothing. */
const watched = (car, answer = () => undefined) => {
  const [sent, sendRaw] = [[], car.sendRaw.bind(car)];
  return { sent, describe: () => car.describe(), open: () => car.open(), close: () => car.close(), sendRaw: async command => { sent.push(command); return answer(command, sent.length) ?? sendRaw(command); } };
};

const two = can => carWith(can ? { '7E8': { ...ENGINE, ...says({ stored: ['P0420'], permanent: ['P0420'] }) }, '7E9': { ...GEARBOX, ...says({ permanent: [] }) } }
  : { 10: { ...ENGINE, ...says({ stored: ['P0420', 'P0171', 'P0301', 'P0113'], can }) }, 18: { ...GEARBOX, ...says({ can }) } });
const CARS = {
  ...Object.fromEntries(MOCK_SCENARIOS.map(scenario => [`simulated car: ${scenario}`, () => watched(new MockTransport(scenario))])),
  'two control modules': () => watched(two(true)),
  'two control modules, an older protocol': () => watched(two(false)),
  'damaged lines': () => watched(two(true), (command, n) => (n % 9 === 0 && !command.startsWith('AT') ? '7E8064100\xfc\\98\r7E9<DATA ERROR\r\r' : undefined)),
  'an adapter that is pulled out in the middle': () => watched(two(true), (command, n) => { if (n > 30) throw new Error('read ECONNRESET'); }),
  'a port that cannot be opened': () => ({ ...watched(two(true)), open: async () => { throw new Error('Could not open serial:COM7: Access denied. See docs/troubleshooting.md.'); } }),
};
for (const [name, car] of Object.entries(CARS)) {
  test(`a recording changes nothing, and gives the same check again: ${name}`, async t => {
    const file = join(folder(t), 'car.txt');
    const compared = text => text.replace(/\| \d+\.\d s \|/g, '| … |').replace('replay (from a recording)', 'test (test)');
    const [without, recorded] = [car(), car()];
    const first = compared(await runCheck(target(without)));
    const recording = new RecordingTransport(target(recorded), file);
    assert.equal(compared(await runCheck(target(recording))), first);
    assert.equal(recording.end(), undefined);
    assert.deepEqual(recorded.sent, without.sent);
    const text = readFileSync(file, 'utf8');
    const replay = new Replay(text);
    assert.equal(compared(await play(replay)), first);
    assert.deepEqual(replay.missing, []);
    assert.match(text, /^# obd2-mcp [\d.]+ .* recording of --check · test \(test\)\n# Holds trouble codes, sensor values, .*No VIN or chassis number was asked for, and no codes were cleared\.\n[^]*\n# end\n$/);
    assert.doesNotMatch(text, /^\S+ > (?:09 ?02|04)$|COM7/m);
  });
}

test('playing back takes as long as the car did: after a long search in vain, nothing is sent for a moment', async t => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const car = watched(carWith({ '7E8': {} }), command => { clock += command.startsWith('AT') ? 20 : 20000; return command.startsWith('AT') ? undefined : 'SEARCHING...\rNO DATA\r\r'; });
  const file = join(folder(t), 'car.txt');
  const recording = new RecordingTransport(target(car), file);
  const now = () => clock;
  const first = await runCheck(target(recording), now);
  recording.end();
  assert.match(first, /"0101": NO DATA \(not sent: the adapter has just searched/);
  const replay = new Replay(readFileSync(file, 'utf8'));
  assert.equal((await play(replay)).replace('replay (from a recording)', 'test (test)'), first, 'also the time of each step');
  assert.deepEqual(replay.missing, []);
});

test('a program that has changed since may ask more often, but gets no answer in another form, and hears what is missing', async () => {
  const replay = new Replay(['0.000 > 0100', '0.100 < 4100981B8011\\r410008080000\\r', '0.200 > ATH1', '0.250 < OK\\r', '0.300 > 0100', '0.400 < 7E8064100981B8011AA\\r', '0.500 > 0101'].join('\r\n'));
  assert.match(await replay.sendRaw('0100'), /^41/);
  assert.match(await replay.sendRaw('0100'), /^41/, 'without headers, although the next one has them');
  await replay.sendRaw('ATH1');
  assert.match(await replay.sendRaw('0100'), /^7E8/);
  await assert.rejects(replay.sendRaw('0101'), /the recording ends here/);
  await assert.rejects(replay.sendRaw('0900'), /"0900" is not in the recording/);
  assert.deepEqual(replay.missing, ['0900 with headers']);
});

test('errors, line ends, NUL and unusual characters come back as they were', async t => {
  const answers = { ATZ: '\r\rELM327 v1.5\r\r', '0100': 'SEARCHING...\r\n41 00 \xffBE\\x3E\r' };
  let hadNul = false;
  const adapter = {
    describe: () => 'serial:COM7', open: async () => {}, close: async () => {}, get hadNul() { return hadNul; },
    sendRaw: async command => { hadNul = command === '0100'; if (!(command in answers)) throw new Error('Timed out after 8000 ms on serial:COM7'); return answers[command]; },
  };
  const file = join(folder(t), 'car.txt');
  let time = 5000;
  const recording = new RecordingTransport(target(adapter), file, '--check', () => time);
  assert.equal(await recording.sendRaw('ATZ'), answers.ATZ);
  time += 1250;
  assert.equal(await recording.sendRaw('0100'), answers['0100']);
  assert.equal(recording.hadNul, true);
  await assert.rejects(recording.sendRaw('03'), /COM7/);
  recording.end();
  const text = readFileSync(file, 'utf8');
  assert.match(text, /^0\.000 < \\r\\rELM327 v1\.5\\r\\r\n1\.250 > 0100\n1\.250 < SEARCHING\.\.\.\\r\\n41 00 \\xffBE\\\\x3E\\r \(with NUL\)\n1\.250 > 03\n1\.250 ! Timed out after 8000 ms on <port>\n/m);
  assert.deepEqual(readRecording(text).map(({ answer, error, hadNul: nul }) => [answer ?? error, nul]), [[answers.ATZ, false], [answers['0100'], true], ['Timed out after 8000 ms on <port>', undefined]]);
});

test('neither the number of the car nor an address stands in the file, wherever it comes from', async t => {
  const number = '014\r0:490201314847\r1:43464332463536\r2:47413030303034\r3:32000000000000\r\r';
  const answers = {
    ATZ: `${number}\r\rELM327 v1.5\r\r`, // a late answer to an earlier program
    ATI: 'OBDII 88:1B:99:0A:1B:2C, 881B990A1B2C, 192.168.4.1, 1HGFC2F56GA000042, ABC12-1234567\r\r',
    '0100': `4100BE3EB813\r${number}`, '0902': number,
    '0101': number.replace('314847', '3148j7'), // damaged on the way
    '0904': '013\r0:490401434143\r1:414C4942524154\r2:494F4E30303100\r\r', // a software number has the same form, and is wanted
  };
  const failing = { '03': 'dlopen(/Users/jane doe/node.napi.node)\n- C:\\Users\\Jane Doe\\x', '07': 'connect ECONNREFUSED fe80::1:35000', '0A': 'getaddrinfo ENOTFOUND janes-car.local' };
  const file = join(folder(t), 'car.txt');
  const recording = new RecordingTransport(target({ describe: () => 'ble:881b990a1b2c', open: async () => {}, close: async () => {}, sendRaw: async command => { if (command in failing) throw new Error(failing[command]); return answers[command]; } }), file);
  for (const [command, answer] of Object.entries(answers)) assert.equal(await recording.sendRaw(command), answer, 'the program itself gets everything');
  for (const command of Object.keys(failing)) await assert.rejects(recording.sendRaw(command));
  recording.end();
  const text = readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /31 ?48 ?47|43 ?46 ?43|47 ?41 ?30|1HGFC|ABC12|1b.?99|192\.168|fe80|jane/i);
  assert.match(text, /0:490401434143\\r1:414C4942524154\\r2:494F4E30303100/);
  assert.match(text, /ELM327 v1\.5.*\n[^]*< OBDII <device>, <data>, <address>, <VIN>, <chassis number>[^]*< 4100BE3EB813\\r014\\r0:\(the answer is not shown/);
});

test('a disk that becomes full ends the recording, not the check', async t => {
  const file = join(folder(t), 'car.txt');
  let room = 20;
  const { writeSync } = fs;
  t.mock.method(fs, 'writeSync', (...args) => { if (room-- <= 0) throw new Error('ENOSPC: no space left on device, write'); return writeSync(...args); });
  syncBuiltinESMExports();
  try {
    const recording = new RecordingTransport(target(new MockTransport('healthy')), file);
    assert.doesNotMatch(await runCheck(target(recording)), /failed|ENOSPC/);
    assert.equal(recording.end(), 'ENOSPC: no space left on device, write');
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.doesNotMatch(readFileSync(file, 'utf8'), /# end/);
});

test('the command writes a new file, never over an old one, and says how to use the option', t => {
  const file = join(folder(t), 'car.txt');
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 60000, env: { ...process.env, OBD2MCP_CONNECTION: '' } });
  const first = run('--check', '--connection', 'mock', '--record', file);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /\| Live values \(01\) \| OK: 10 of 10 read \|/);
  assert.match(first.stderr, /Recorded in .*car\.txt\. Read it before you share it/);
  const before = readFileSync(file, 'utf8');
  assert.match(before, /^# .* · simulated car\n/);
  const missing = join(file, '..', 'nowhere', 'car.txt');
  for (const [args, expected] of [
    [['--check', '--connection', 'mock', '--record', file], /car\.txt is there already\. Choose another name/],
    [['--check', '--record', missing], /There is no folder .*nowhere for the recording\./],
    [['--check', '--record'], /--record needs the name of a new file, for example --record my-car\.txt/],
    [['--check', '--record', '--wifi'], /--record needs the name of a new file/],
    [['--check', '--record', 'a.txt', '--record', 'b.txt'], /Specify --record only once/],
    [['--record', file], /--record requires --check/],
    [['--list-ports', '--record', file], /--list-ports cannot be combined with --record/],
  ]) {
    const { status, stdout, stderr } = run(...args);
    assert.deepEqual([status, stdout], [1, ''], args.join(' '));
    assert.match(stderr, expected);
    assert.doesNotMatch(stderr, /Error:|\n {4}at |Looking for/, 'one sentence, before the search, and no trace of the program');
  }
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.ok(!existsSync(missing));
});
