// obd2-mcp --report: the report without an AI app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockTransport } from '../dist/mock.js';
import { loadReports } from '../dist/history.js';
import { readReport } from '../dist/read-report.js';
import { carWith, ENGINE, says } from './car-fakes.mjs';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const folder = t => {
  const path = mkdtempSync(join(tmpdir(), 'obd2-report-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
};
const real = transport => ({ transport, mock: false, kind: 'test', how: 'test' });
const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 60000, env: { ...process.env, OBD2MCP_CONNECTION: '', OBD2MCP_REPORT_DIR: '' } });

test('the report of a car is shown and kept as text and as data, without its number', async t => {
  const dir = join(folder(t), 'car-reports'); // made when it is needed
  const steps = [];
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'], permanent: ['P0420'] }) } });
  const { text, saved, problem, nothing } = await readReport(real(car), 'ja', dir, step => steps.push(step));
  assert.deepEqual([problem, nothing], [undefined, false]);
  assert.match(text, /^# 車両診断レポート\n[^]*記録されたコード：P0420/);
  assert.deepEqual(readdirSync(dir).sort(), [...saved].sort());
  const [readable, data] = saved;
  assert.equal(readable, data.replace(/\.json$/, '.md'));
  assert.equal(readFileSync(join(dir, readable), 'utf8'), `${text}\n`);
  // A server with this folder finds the report when it starts, and does not stumble over the text file.
  assert.deepEqual(loadReports(dir, 10).map(({ file }) => file), [data]);
  assert.match(steps[0], /Reading trouble codes \(1 of 5\)/);
  assert.ok(!car.sent.includes('0902') && !car.sent.includes('04'), 'neither the number of the car nor clearing');
});

test('without a folder nothing is written; the simulated car is never kept', async t => {
  assert.deepEqual((await readReport(real(new MockTransport('healthy')), 'en', undefined)).saved, []);
  const dir = folder(t);
  const { saved, text } = await readReport({ ...real(new MockTransport('catalyst')), mock: true }, 'en', dir);
  assert.deepEqual([saved, readdirSync(dir)], [[], []]);
  assert.match(text, /simulated/i);
});

test('a folder that cannot be used does not cost the report', async t => {
  const file = join(folder(t), 'file');
  writeFileSync(file, '');
  const { text, saved, problem, nothing } = await readReport(real(new MockTransport('catalyst')), 'en', join(file, 'inside'));
  assert.match(text, /P0420/);
  assert.deepEqual([saved, nothing], [[], false]);
  assert.match(problem, /Could not save the report/);
});

test('when nothing was read, there is a reason and a next step instead of an empty report', async () => {
  const silent = { ...carWith({ '7E8': {} }), open: async () => { throw new Error('connect ECONNREFUSED 192.168.0.10:35000'); } };
  const { nothing, saved, problem } = await readReport(real(silent), 'en', undefined);
  assert.deepEqual([nothing, saved], [true, []]);
  assert.match(problem, /ECONNREFUSED.*obd2-mcp --report in a terminal|ECONNREFUSED.*WiFi adapter/s);
  // The adapter answers, the car does not.
  const { nothing: none, problem: why } = await readReport(real(carWith({ '7E8': {} })), 'en', undefined);
  assert.equal(none, true);
  assert.ok(why.length > 20, why);
});

test('the command: the text on stdout, everything else on stderr, and clear words for wrong options', t => {
  const file = join(folder(t), 'car.txt');
  const { status, stdout, stderr } = run('--report', '--connection', 'mock', '--lang', 'ja', '--record', file);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^# 車両診断レポート\n/);
  assert.doesNotMatch(stdout, /Reading|Recorded|later/);
  assert.match(stderr, /Reading live data \(4 of 5\)…\n[^]*To ask about it later, give this text to Claude or another AI app\.\nRecorded in /);
  assert.ok(existsSync(file));
  const failed = run('--report', '--connection', 'tcp:127.0.0.1:1');
  assert.deepEqual([failed.status, failed.stdout], [1, '']);
  assert.match(failed.stderr, /Nothing could be read\. .*ECONNREFUSED/);
  for (const [args, expected] of [
    [['--report', '--check'], /--check cannot be combined with --report/],
    [['--report', '--demo'], /--report cannot be combined with --demo/],
    [['--report', '--lang', 'fr'], /--lang requires en or ja/],
    [['--report', '--save'], /--save needs the name of a folder/],
    [['--save', 'x'], /--save requires --report/],
    [['--check', '--lang', 'ja'], /--check cannot be combined with --lang/],
    [['--wifi'], /--wifi requires --check or --report/],
    [['--lang', 'ja'], /--lang requires --demo --summary or --report/],
  ]) assert.match(run(...args).stderr, expected, args.join(' '));
});
