// obd2-mcp --check --record <file>, and playing such a file back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOCK_SCENARIOS, MockTransport } from '../dist/mock.js';
import { runCheck } from '../dist/check.js';
import { RecordingTransport } from '../dist/record.js';
import { Replay, readRecording } from './replay.mjs';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const folder = t => {
  const path = mkdtempSync(join(tmpdir(), 'obd2-record-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
};
const target = transport => ({ transport, mock: false, kind: 'test', how: 'test' });
const withoutTimes = text => text.replace(/\| \d+\.\d s \|/g, '| … |');

/** The check with a recording, then the same check from the recording. */
async function twice(t, transport) {
  const file = join(folder(t), 'car.txt');
  const recording = new RecordingTransport(transport, file);
  const first = await runCheck(target(recording));
  recording.end();
  const text = readFileSync(file, 'utf8');
  const replay = new Replay(text);
  const second = await runCheck(target(replay));
  return { first: withoutTimes(first), second: withoutTimes(second), text, missing: replay.missing };
}

for (const scenario of MOCK_SCENARIOS) {
  test(`the recording of a check gives the same check again: ${scenario}`, async t => {
    const { first, second, text, missing } = await twice(t, new MockTransport(scenario));
    assert.equal(second, first);
    assert.deepEqual(missing, []);
    assert.match(text, /^# obd2-mcp [\d.]+, recording of --check\. Read-only: no VIN or chassis number was asked for, and no codes were cleared\.\n/);
    assert.doesNotMatch(text, /^\S+ > (?:09 ?02|04)$/m);
  });
}

test('errors, line ends, NUL and unusual characters come back as they were, and no port stands in the file', async t => {
  const answers = { ATZ: '\r\rELM327 v1.5\r\r', '0100': 'SEARCHING...\r\n41 00 \xffBE\\x3E\r' };
  let hadNul = false;
  const adapter = {
    describe: () => 'serial:COM7', open: async () => {}, close: async () => {}, get hadNul() { return hadNul; },
    sendRaw: async command => { hadNul = command === '0100'; if (!(command in answers)) throw new Error('Timed out after 8000 ms on serial:COM7'); return answers[command]; },
  };
  const file = join(folder(t), 'car.txt');
  let time = 5000;
  const recording = new RecordingTransport(adapter, file, () => time);
  assert.equal(await recording.sendRaw('ATZ'), answers.ATZ);
  time += 1250;
  assert.equal(await recording.sendRaw('0100'), answers['0100']);
  assert.equal(recording.hadNul, true);
  await assert.rejects(recording.sendRaw('03'), /COM7/);
  await assert.rejects(recording.sendRaw('0902'), /COM7/);
  recording.end();
  const text = readFileSync(file, 'utf8');
  assert.match(text, /^0\.000 < \\r\\rELM327 v1\.5\\r\\r\n1\.250 > 0100\n1\.250 < SEARCHING\.\.\.\\r\\n41 00 \\xffBE\\\\x3E\\r \(with NUL\)\n1\.250 > 03\n1\.250 ! Timed out after 8000 ms on <port>\n/m);
  assert.doesNotMatch(text, /COM7/);
  assert.deepEqual(readRecording(text).map(({ answer, hadNul: nul }) => [answer, nul]), [[answers.ATZ, false], [answers['0100'], true], [undefined, undefined], [undefined, undefined]]);
});

test('the answer to a request for the number of the car is never written', async t => {
  const file = join(folder(t), 'car.txt');
  const recording = new RecordingTransport(new MockTransport('catalyst'), file);
  assert.match(await recording.sendRaw('0902'), /49 ?02/);
  recording.end();
  const text = readFileSync(file, 'utf8');
  assert.match(text, /< \(not written: it can hold the VIN or chassis number\)\n/);
  assert.doesNotMatch(text, /49 ?02/);
});

test('the command writes a new file, never over an old one, and says how to use the option', t => {
  const file = join(folder(t), 'car.txt');
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 30000, env: { ...process.env, OBD2MCP_CONNECTION: '' } });
  const first = run('--check', '--connection', 'mock', '--record', file);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /\| Live values \(01\) \| OK: 10 of 10 read \|/);
  assert.match(first.stderr, /Recorded in .*car\.txt\. Read it before you share it/);
  const before = readFileSync(file, 'utf8');
  const second = run('--check', '--connection', 'mock', '--record', file);
  assert.notEqual(second.status, 0);
  assert.match(second.stderr, /is there already\. Choose another name/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.match(run('--check', '--connection', 'mock', '--record').stderr, /--record needs the name of a new file/);
  assert.match(run('--record', file).stderr, /--record requires --check/);
});
