import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';
import { displayValue, unitSystem } from '../dist/units.js';

test('the units setting', () => {
  assert.equal(unitSystem({}), 'metric');
  assert.equal(unitSystem({ OBD2MCP_UNITS: 'metric' }), 'metric');
  assert.equal(unitSystem({ OBD2MCP_UNITS: ' Imperial ' }), 'imperial');
  assert.equal(unitSystem({ OBD2MCP_UNITS: 'US' }), 'imperial');
  assert.equal(unitSystem({ OBD2MCP_UNITS: 'kelvin' }), 'metric');
});

test('conversions to US units', () => {
  assert.deepEqual(displayValue(89, 'degC', 'imperial'), { value: 192.2, unit: 'degF' });
  assert.deepEqual(displayValue(-40, 'degC', 'imperial'), { value: -40, unit: 'degF' });
  assert.deepEqual(displayValue(100, 'km/h', 'imperial'), { value: 62.14, unit: 'mph' });
  assert.deepEqual(displayValue(350, 'km', 'imperial'), { value: 217.48, unit: 'mi' });
  assert.deepEqual(displayValue(100, 'kPa', 'imperial'), { value: 14.5, unit: 'psi' });
  assert.deepEqual(displayValue(-180, 'Pa', 'imperial'), { value: -0.72, unit: 'inH2O' });
  assert.deepEqual(displayValue(249.08891, 'Pa', 'imperial'), { value: 1, unit: 'inH2O' });
  assert.deepEqual(displayValue(-180, 'Pa', 'metric'), { value: -180, unit: 'Pa' });
  assert.deepEqual(displayValue(3.79, 'L/h', 'imperial'), { value: 1, unit: 'gal/h' });
  assert.deepEqual(displayValue(748, 'rpm', 'imperial'), { value: 748, unit: 'rpm' });
  assert.deepEqual(displayValue(89, 'degC', 'metric'), { value: 89, unit: 'degC' });
});

async function session(t, units) {
  const server = buildServer(new Elm327(new MockTransport('catalyst')), true, { units });
  const client = new Client({ name: 'units-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  return client;
}

test('imperial: the readable report uses US units, tool data stays metric, and the assistant is told', async t => {
  const client = await session(t, 'imperial');
  assert.match(client.getInstructions(), /The user prefers US units/);
  assert.match(client.getInstructions(), /inches of water/);
  const report = JSON.parse((await client.callTool({ name: 'read_diagnostic_report', arguments: {} })).content[0].text);
  assert.equal(report.sections.read_live_data.data.live_data.coolant_temp.unit, 'degC', 'results stay metric');
  const text = (await client.callTool({ name: 'format_diagnostic_report', arguments: {} })).content[0].text;
  assert.match(text, /\| Engine coolant temperature \| 190\.4°F \|/, 'freeze frame 88 °C');
  assert.match(text, /\| Vehicle speed \| 60\.89 mph \|/, 'freeze frame 98 km/h');
  assert.match(text, /\| Intake manifold absolute pressure \| 5\.95 psi \|/);
  const metric = (await client.callTool({ name: 'format_diagnostic_report', arguments: { units: 'metric' } })).content[0].text;
  assert.match(metric, /\| Vehicle speed \| 98 km\/h \|/);
  const latestEn = (await client.readResource({ uri: 'obd2://report/latest.md' })).contents[0].text;
  assert.match(latestEn, /\| Engine coolant temperature \| 190\.4°F \|/);
  const latestJa = (await client.readResource({ uri: 'obd2://report/latest.ja.md' })).contents[0].text;
  assert.match(latestJa, /\| 冷却水温 \| 190\.4°F \|/);
});

test('metric by default, with no units instruction', async t => {
  const client = await session(t, 'metric');
  assert.doesNotMatch(client.getInstructions(), /US units/);
  await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
  const text = (await client.callTool({ name: 'format_diagnostic_report', arguments: {} })).content[0].text;
  assert.match(text, /\| Engine coolant temperature \| 88°C \|/);
  const us = (await client.callTool({ name: 'format_diagnostic_report', arguments: { units: 'imperial' } })).content[0].text;
  assert.match(us, /\| Engine coolant temperature \| 190\.4°F \|/);
});

/** The command with the units of the settings as given; the mock car, whatever the machine is set to. */
function run(args, units) {
  const { OBD2MCP_UNITS: _, ...env } = process.env;
  return spawnSync(process.execPath, ['dist/index.js', ...args], {
    env: { ...env, OBD2MCP_CONNECTION: 'mock', ...(units ? { OBD2MCP_UNITS: units } : {}) }, encoding: 'utf8', timeout: 60000,
  });
}

test('--units chooses the units of the report in a terminal, and comes before the setting', () => {
  const us = run(['--report', '--units', 'imperial']);
  assert.equal(us.status, 0, us.stderr);
  assert.match(us.stdout, /\| Engine coolant temperature \| 190\.4°F \|/);
  assert.match(us.stdout, /\| Vehicle speed \| 60\.89 mph \|/);
  const ja = run(['--report', '--lang', 'ja', '--units', 'imperial']);
  assert.match(ja.stdout, /^# 車両診断レポート\n[^]*190\.4°F/);
  assert.match(run(['--report']).stdout, /\| Engine coolant temperature \| 88°C \|/);
  assert.match(run(['--report'], 'imperial').stdout, /190\.4°F/, 'the setting still works');
  assert.match(run(['--report', '--units', 'metric'], 'imperial').stdout, /\| Engine coolant temperature \| 88°C \|/);
});

test('--units chooses the units of the demo summary', () => {
  const us = run(['--demo', '--summary', '--scenario', 'cleared', '--units', 'imperial']);
  assert.equal(us.status, 0, us.stderr);
  assert.match(us.stdout, /Since codes were last cleared: 1 warm-up, 7\.46 mi\n/);
  assert.match(us.stdout, /coolant temperature: [\d.]+°F\n/);
  assert.match(run(['--demo', '--summary', '--units', 'metric'], 'imperial').stdout, /coolant temperature: \d+°C\n/);
});

test('--units tells the assistant, too, when it starts the server', async () => {
  const { OBD2MCP_UNITS: _, ...env } = process.env;
  for (const [units, expected] of [['imperial', true], ['metric', false]]) {
    const transport = new StdioClientTransport({
      command: process.execPath, args: ['dist/index.js', '--connection', 'mock', '--units', units],
      env: { ...env, OBD2MCP_UNITS: expected ? 'metric' : 'imperial' }, stderr: 'pipe',
    });
    const client = new Client({ name: 'units-option-test', version: '1' });
    try {
      await client.connect(transport);
      assert.equal(/The user prefers US units/.test(client.getInstructions()), expected, units);
      await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
      const text = (await client.callTool({ name: 'format_diagnostic_report', arguments: {} })).content[0].text;
      assert.match(text, expected ? /\| Engine coolant temperature \| 190\.4°F \|/ : /\| Engine coolant temperature \| 88°C \|/, units);
      for (const uri of ['obd2://report/latest.md', 'obd2://report/latest.ja.md']) {
        const res = (await client.readResource({ uri })).contents[0].text;
        assert.match(res, expected ? /190\.4°F/ : /88°C/, `${uri} (${units})`);
      }
    } finally { await client.close(); }
  }
});

test('--units: clear words for a wrong value or place', () => {
  for (const [args, expected] of [
    [['--report', '--units'], /--units requires metric or imperial/],
    [['--report', '--units', 'kelvin'], /--units requires metric or imperial/],
    [['--units', 'us'], /--units requires metric or imperial/],
    [['--report', '--units', 'metric', '--units', 'imperial'], /Specify --units only once/],
    [['--demo', '--units', 'imperial'], /--units requires --summary with --demo/],
    [['--check', '--units', 'imperial'], /--check cannot be combined with --units/],
    [['--list-ports', '--units', 'imperial'], /--list-ports cannot be combined with --units/],
    [['--units=imperial'], /Write the value after a space, e\.g\. --units imperial/],
  ]) {
    const wrong = run(args);
    assert.equal(wrong.status, 1, args.join(' '));
    assert.match(wrong.stderr, expected, args.join(' '));
    assert.equal(wrong.stdout, '', args.join(' '));
  }
});
