import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';
import { loadReports, reportDir, reportFileName } from '../dist/history.js';
import { readReport } from '../dist/read-report.js';

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'obd2-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A server whose vehicle answers like the mock but counts as a real car (mock = false), so reports are saved. */
async function session(t, { dir, simulated = false, scenario = 'catalyst', car = new MockTransport(scenario), ...deps }) {
  const server = buildServer(new Elm327(car), simulated, { reportDir: dir, ...deps });
  const client = new Client({ name: 'history-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  return { client, call };
}

test('the setting: blank means off', () => {
  assert.equal(reportDir({}), undefined);
  assert.equal(reportDir({ OBD2MCP_REPORT_DIR: '  ' }), undefined);
  assert.equal(reportDir({ OBD2MCP_REPORT_DIR: ' /tmp/x ' }), '/tmp/x');
  // The settings of the Claude Code plugin take a text, and nothing expands it: without this, a folder named "~" appears in the user's project.
  assert.equal(reportDir({ OBD2MCP_REPORT_DIR: '~/car-reports' }), `${homedir()}/car-reports`);
  assert.equal(reportDir({ OBD2MCP_REPORT_DIR: '~' }), homedir());
  assert.equal(reportDir({ OBD2MCP_REPORT_DIR: '/tmp/~x' }), '/tmp/~x');
  assert.equal(reportFileName('2026-11-28T09:15:00.123Z'), 'obd2-report-20261128T091500123Z.json');
});

test('real-vehicle reports are saved and come back after a restart for comparison', async t => {
  const dir = folder(t);
  const first = await session(t, { dir });
  const a = await first.call('read_diagnostic_report', { pids: ['rpm'] });
  await new Promise(r => setTimeout(r, 5));
  const b = await first.call('read_diagnostic_report', { pids: ['rpm'] });
  assert.match(a.saved_as, /^obd2-report-\d{8}T\d{9}Z\.json$/);
  const files = readdirSync(dir).sort();
  assert.deepEqual(files, [a.saved_as, b.saved_as].sort());
  const stored = JSON.parse(readFileSync(join(dir, a.saved_as), 'utf8'));
  for (const key of ['session_report_number', 'saved_as', 'source', 'loaded_from']) assert.equal(key in stored, false, key);
  assert.doesNotMatch(JSON.stringify(stored), /1HGFC2F56GA000042|"source"/);

  // A new server (for example after Claude Desktop restarts) loads them as reports 1 and 2.
  const second = await session(t, { dir });
  const one = JSON.parse((await second.client.readResource({ uri: 'obd2://reports/1' })).contents[0].text);
  assert.equal(one.loaded_from, files[0]);
  assert.equal(one.session_report_number, 1);
  const c = await second.call('read_diagnostic_report', { pids: ['rpm'] });
  assert.equal(c.session_report_number, 3);
  const compared = await second.call('compare_diagnostic_reports');
  assert.equal(compared.earlier.report_number, 2);
  assert.equal(compared.later.report_number, 3);
  assert.equal(readdirSync(dir).length, 3);
  assert.match((await second.call('format_diagnostic_report', { report_number: 9 })).error, /kept in this session: 1, 2, 3\.$/, 'its own file is not found again');
});

test('a report that obd2-mcp --report saves while the server is running is found without a restart', async t => {
  const dir = folder(t);
  const { client, call } = await session(t, { dir, simulated: true });
  assert.equal((await call('connection_status')).saved_reports, undefined);
  const atTheCar = scenario => readReport({ transport: new MockTransport(scenario), mock: false, kind: 'test', how: 'test' }, 'en', dir);
  await atTheCar('catalyst');
  assert.match((await call('connection_status')).saved_reports, /^Reports of a real car from earlier: 1, the latest from \d{4}-.*call format_diagnostic_report\. That needs no connection\.$/);
  const shown = async args => (await client.callTool({ name: 'format_diagnostic_report', arguments: args ?? {} })).content[0].text;
  assert.match(await shown(), /^# Vehicle diagnostic report\n\nCollected [^(\n]+ through a generic [^]*Stored codes: P0420/, 'it is not called a report of this session');
  await new Promise(r => setTimeout(r, 5));
  await atTheCar('healthy');
  const { earlier, later, stored_dtcs } = await call('compare_diagnostic_reports');
  assert.deepEqual([earlier.report_number, later.report_number, stored_dtcs.gone], [1, 2, ['P0420']]);
  // One of this session comes behind them, and none is there twice.
  assert.equal((await call('read_diagnostic_report', { pids: ['rpm'] })).session_report_number, 3);
  assert.match(await shown({ report_number: 2 }), /Stored codes: none/);
  assert.match((await call('format_diagnostic_report', { report_number: 9 })).error, /kept in this session: 1, 2, 3\./);
});

test('simulated reports are not saved, and history is off without a folder', async t => {
  const dir = folder(t);
  const mock = await session(t, { dir, simulated: true });
  const report = await mock.call('read_diagnostic_report', { pids: ['rpm'] });
  assert.equal(report.saved_as, undefined);
  assert.deepEqual(readdirSync(dir), []);
  const off = await session(t, { dir: null });
  assert.equal((await off.call('read_diagnostic_report', { pids: ['rpm'] })).saved_as, undefined);
});

test('the report of the simulated car does not get into the folder, at whatever moment the adapter is changed at its end', async t => {
  const dir = folder(t);
  /** The new adapter is ready so many turns after the last request of the report. */
  const change = async (requests, turns) => {
    const [mock, other] = [new MockTransport('catalyst'), new MockTransport('healthy')];
    let sent = 0, end;
    const over = new Promise(resolve => { end = resolve; });
    const car = { describe: () => mock.describe(), open: () => mock.open(), close: () => mock.close(), sendRaw: command => { if (++sent === requests) end(); return mock.sendRaw(command); } };
    const adapter = { describe: () => 'serial:COM5@38400', open: () => other.open(), close: () => other.close(), sendRaw: async command => { if (command === 'ATSP0') { await over; for (let i = 0; i < turns; i++) await undefined; } return other.sendRaw(command); } };
    const { call } = await session(t, { dir, simulated: true, car, connect: () => ({ transport: adapter, mock: false }) });
    const [report] = await Promise.all([call('read_diagnostic_report'), requests && call('use_adapter', { connection: 'serial:COM5' })]);
    assert.deepEqual(readdirSync(dir), [], `${turns} turns after the last request`);
    return { sent, dropped: 'error' in report };
  };
  const { sent } = await change();
  const dropped = [];
  for (let turns = 0; turns < 80; turns++) dropped.push((await change(sent, turns)).dropped);
  assert.deepEqual([dropped[0], dropped.at(-1)], [true, false], 'from before the last look at the connection until after the end');
});

test('a folder that cannot be written does not stop the report', async t => {
  const dir = folder(t);
  const notAFolder = join(dir, 'file');
  writeFileSync(notAFolder, 'x');
  const { call } = await session(t, { dir: notAFolder });
  const report = await call('read_diagnostic_report', { pids: ['rpm'] });
  assert.match(report.history_error, /^Could not save the report to the history folder/);
  assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0420']);
});

test('loading keeps the newest valid real-vehicle reports, oldest first', t => {
  const dir = folder(t);
  const report = (simulated, stamp) => JSON.stringify({ schema_version: 1, started_at: stamp, simulated, sections: { read_dtcs: { is_error: false, data: { stored_dtcs: [] } } } });
  for (let i = 0; i < 12; i++) writeFileSync(join(dir, `obd2-report-202611${String(10 + i).padStart(2, '0')}T090000000Z.json`), report(false, `2026-11-${10 + i}T09:00:00.000Z`));
  writeFileSync(join(dir, 'obd2-report-20261130T090000000Z.json'), 'not json');
  writeFileSync(join(dir, 'obd2-report-20261131T090000000Z.json'), report(true, '2026-11-31T09:00:00.000Z'));
  writeFileSync(join(dir, 'notes.txt'), 'ignored');
  const loaded = loadReports(dir, 10);
  assert.equal(loaded.length, 8, 'the last ten files include two that are skipped');
  assert.equal(loaded[0].file, 'obd2-report-20261114T090000000Z.json');
  assert.equal(loaded.at(-1).file, 'obd2-report-20261121T090000000Z.json');
  assert.deepEqual(loadReports(join(dir, 'missing'), 10), []);
});
