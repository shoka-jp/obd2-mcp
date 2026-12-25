import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';

// A busy Mac has needed more than 5 s to start a process. The limit is only for one that hangs.
const timeout = 60000;

async function createClient(scenario) {
  const server = buildServer(new Elm327(new MockTransport(scenario)), true);
  const client = new Client({ name: 'scenario-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return { client, server };
}

async function call(client, name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  assert.notEqual(r.isError, true, r.content[0].text);
  return JSON.parse(r.content[0].text);
}

for (const [scenario, code] of [['catalyst', 'P0420'], ['misfire', 'P0301'], ['lean', 'P0171'], ['evap', 'P0456'], ['healthy', null], ['cleared', null]]) {
  test(`${scenario}: codes, freeze frame and simulation label`, async () => {
    const { client, server } = await createClient(scenario);
    try {
      const codes = await call(client, 'read_dtcs');
      assert.equal(codes.simulated, true);
      assert.match(codes.source, new RegExp(`mock:${scenario}`));
      assert.deepEqual(codes.stored_dtcs, code ? [code] : []);
      assert.equal(codes.mil_on, Boolean(code));
      const freeze = await call(client, 'read_freeze_frame');
      assert.equal(freeze.freeze_frame?.dtc ?? null, code);
      if (scenario === 'lean') {
        const live = await call(client, 'read_live_data', { pids: ['ltft_b1'] });
        assert.ok(live.live_data.ltft_b1.value > 10);
        // This scenario has a wide-range upstream sensor: measured lambda near 1, and no switching-sensor voltage.
        const o2 = await call(client, 'read_live_data', { pids: ['o2_b1s1_lambda', 'o2_b1s1_voltage'] });
        assert.equal(o2.live_data.o2_b1s1_lambda.unit, 'lambda');
        assert.ok(Math.abs(o2.live_data.o2_b1s1_lambda.value - 1) <= 0.021);
        assert.ok(!Number.isFinite(o2.live_data.o2_b1s1_voltage?.value));
        const supported = await call(client, 'read_supported_pids');
        assert.ok(JSON.stringify(supported).includes('o2_b1s1_lambda'));
      }
    } finally { await client.close(); await server.close(); }
  });
}

test('cleared: no stored codes, but the permanent code and incomplete monitors remain', async () => {
  const { client, server } = await createClient('cleared');
  try {
    const codes = await call(client, 'read_dtcs');
    assert.deepEqual(codes.stored_dtcs, []);
    assert.equal(codes.mil_on, false);
    assert.deepEqual((await call(client, 'read_permanent_dtcs')).permanent_dtcs, ['P0420']);
    const monitors = (await call(client, 'read_readiness')).readiness_monitors;
    for (const name of ['catalyst', 'evaporative_system', 'oxygen_sensor']) assert.equal(monitors[name], 'incomplete', name);
    assert.equal(monitors.misfire, 'complete');
    const readiness = await call(client, 'read_readiness');
    assert.deepEqual(readiness.incomplete_monitors, ['catalyst', 'evaporative_system', 'oxygen_sensor']);
    assert.equal(readiness.supported_count, 8);
    assert.equal(readiness.complete_count, 5);
    // This drive: EVAP has not started; the catalyst and O2 sensor tests are still running.
    assert.equal(readiness.this_drive_cycle.monitors.evaporative_system, 'not_enabled');
    assert.deepEqual(readiness.this_drive_cycle.incomplete_monitors, ['catalyst', 'oxygen_sensor']);
    const live = await call(client, 'read_live_data', { pids: ['distance_with_mil'] });
    assert.equal(live.live_data.distance_with_mil.value, 0);
  } finally { await client.close(); await server.close(); }
});

test('partial: unsupported sensors remain missing and no freeze frame is available', async () => {
  const { client, server } = await createClient('partial');
  try {
    const codes = await call(client, 'read_dtcs');
    assert.equal(codes.simulated, true);
    assert.match(codes.source, /mock:partial/);
    assert.deepEqual(codes.stored_dtcs, ['P0128']);
    assert.equal(codes.mil_on, true);

    const freeze = await call(client, 'read_freeze_frame');
    assert.equal(freeze.freeze_frame, null);
    assert.match(freeze.note, /unavailable/i);

    const support = await call(client, 'read_supported_pids');
    const unsupported = ['maf', 'stft_b2', 'ltft_b2', 'oil_temp', 'ambient_temp'];
    for (const name of unsupported) {
      assert.ok(support.not_advertised_sensor_names.includes(name), name);
      assert.ok(!support.supported_sensor_names.includes(name), name);
    }

    const live = await call(client, 'read_live_data');
    assert.equal(live.live_data.coolant_temp.value, 72);
    assert.ok('maf' in live.live_data, 'maf key should remain present in default live data');
    assert.equal(live.live_data.maf.value, undefined);
    assert.match(live.live_data.maf.error, /No data/i);
  } finally { await client.close(); await server.close(); }
});

test('readiness reports the oxygen sensor locations each scenario simulates', async () => {
  for (const [scenario, expected] of [
    ['catalyst', { pid: '13', present: ['B1S1', 'B1S2'] }],
    ['lean', { pid: '13', present: ['B1S1', 'B1S2'] }], // wide-range upstream sensor, same location
    ['misfire', { pid: '13', present: ['B1S1', 'B1S2', 'B2S1', 'B2S2'] }], // two-bank engine
    ['diesel', null], // no oxygen sensor PIDs in this scenario
  ]) {
    const { client, server } = await createClient(scenario);
    try {
      assert.deepEqual((await call(client, 'read_readiness')).oxygen_sensors, expected, scenario);
    } finally { await client.close(); await server.close(); }
  }
});

test('readiness summary counts only supported monitors', async () => {
  for (const [scenario, incomplete] of [['healthy', []], ['catalyst', ['evaporative_system']]]) {
    const { client, server } = await createClient(scenario);
    try {
      const readiness = await call(client, 'read_readiness');
      assert.deepEqual(readiness.incomplete_monitors, incomplete, scenario);
      assert.equal(readiness.supported_count, 8, scenario);
      assert.equal(readiness.complete_count, 8 - incomplete.length, scenario);
      assert.ok(!readiness.incomplete_monitors.includes('heated_catalyst'), 'not_supported monitors are never listed as incomplete');
    } finally { await client.close(); await server.close(); }
  }
});

test('clearing one mock session resets readiness but not other sessions', async () => {
  const a = await createClient('catalyst');
  const b = await createClient('catalyst');
  try {
    await call(a.client, 'clear_dtcs', { confirm: true });
    assert.deepEqual((await call(a.client, 'read_dtcs')).stored_dtcs, []);
    assert.equal((await call(a.client, 'read_readiness')).readiness_monitors.catalyst, 'incomplete');
    assert.deepEqual((await call(b.client, 'read_dtcs')).stored_dtcs, ['P0420']);
    assert.equal((await call(b.client, 'read_readiness')).readiness_monitors.catalyst, 'complete');
  } finally { await a.client.close(); await a.server.close(); await b.client.close(); await b.server.close(); }
});

test('clearing mock codes resets distance_with_mil to 0 only when supported', async () => {
  const { client, server } = await createClient('catalyst');
  try {
    const before = await call(client, 'read_live_data', { pids: ['distance_with_mil'] });
    assert.equal(before.live_data.distance_with_mil.value, 128);
    await call(client, 'clear_dtcs', { confirm: true });
    const after = await call(client, 'read_live_data', { pids: ['distance_with_mil'] });
    assert.equal(after.live_data.distance_with_mil.value, 0);
  } finally { await client.close(); await server.close(); }

  const unsupportedMock = new MockTransport('catalyst');
  delete unsupportedMock.state.live.distance_with_mil;
  assert.equal(await unsupportedMock.sendRaw('04'), '44\r');
  assert.equal(await unsupportedMock.sendRaw('0121'), 'NO DATA\r');
  assert.equal('distance_with_mil' in unsupportedMock.state.live, false);
});

test('unknown scenario is rejected before the mock server starts', () => {
  const result = spawnSync(process.execPath, ['dist/index.js'], {
    env: { ...process.env, OBD2MCP_CONNECTION: 'mock', OBD2MCP_MOCK_SCENARIO: 'unknown' }, encoding: 'utf8', timeout,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown mock scenario/);
  assert.doesNotMatch(result.stderr, /obd2-mcp ready/);
});

test('misfire: the bank 2 oxygen sensors can be read on the simulated two-bank engine', async () => {
  const { client, server } = await createClient('misfire');
  try {
    const live = (await call(client, 'read_live_data', { pids: ['o2_b2s1_voltage', 'o2_b2s1_voltage_pid16', 'o2_b2s1_lambda', 'o2_b2s2_voltage', 'o2_b2s2_voltage_pid17'] })).live_data;
    assert.equal(live.o2_b2s1_voltage.unit, 'V');
    assert.ok(live.o2_b2s1_voltage.value >= 0.1 && live.o2_b2s1_voltage.value <= 0.8, JSON.stringify(live.o2_b2s1_voltage));
    // The car lists its sensors with PID 13, so the PID 1D name is refused without being read.
    assert.match(live.o2_b2s1_voltage_pid16.error, /Use o2_b2s1_voltage /);
    // A switching sensor: the wide-range PID does not answer.
    assert.match(live.o2_b2s1_lambda.error, /^No data/);
    // The downstream sensor after the bank 2 catalyst reads steady, like the bank 1 one.
    assert.deepEqual(live.o2_b2s2_voltage, { value: 0.68, unit: 'V' });
    assert.match(live.o2_b2s2_voltage_pid17.error, /Use o2_b2s2_voltage /);
    const supported = await call(client, 'read_supported_pids');
    assert.deepEqual(supported.oxygen_layout_dependent_sensor_names, ['o2_b2s1_voltage', 'o2_b2s2_voltage']);
  } finally { await client.close(); await server.close(); }
  // The other scenarios stay single-bank.
  const other = await createClient('catalyst');
  try {
    const live = (await call(other.client, 'read_live_data', { pids: ['o2_b2s1_voltage', 'o2_b2s2_voltage'] })).live_data;
    assert.match(live.o2_b2s1_voltage.error, /^No data/);
    assert.match(live.o2_b2s2_voltage.error, /^No data/);
  } finally { await other.client.close(); await other.server.close(); }
});

test('environment scenario is honored over a real stdio client', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['dist/index.js'],
    env: { ...process.env, OBD2MCP_CONNECTION: 'mock', OBD2MCP_MOCK_SCENARIO: 'lean' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-test', version: '1' });
  try {
    await client.connect(transport);
    const result = await call(client, 'read_dtcs');
    assert.deepEqual(result.stored_dtcs, ['P0171']);
    assert.equal(result.simulated, true);
  } finally { await client.close(); }
});

test('scenario setting does not affect real connection selection', () => {
  const result = spawnSync(process.execPath, ['dist/index.js'], {
    env: { ...process.env, OBD2MCP_CONNECTION: 'serial:/nonexistent', OBD2MCP_MOCK_SCENARIO: 'unknown' }, encoding: 'utf8', timeout,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.match(result.stderr, /serial:\/nonexistent/);
});

test('diesel: diesel readiness monitors, a particulate filter code, and readable labels', async () => {
  const { client, server } = await createClient('diesel');
  try {
    const call = async name => JSON.parse((await client.callTool({ name, arguments: {} })).content[0].text);
    const readiness = await call('read_readiness');
    assert.equal(readiness.engine_type, 'compression_ignition');
    assert.deepEqual(readiness.incomplete_monitors, ['pm_filter']);
    assert.equal(readiness.readiness_monitors.nox_scr, 'complete');
    assert.equal(readiness.readiness_monitors.catalyst, undefined);
    assert.deepEqual((await call('read_dtcs')).stored_dtcs, ['P2463']);
    await call('read_diagnostic_report');
    const text = (await client.callTool({ name: 'format_diagnostic_report', arguments: { language: 'ja' } })).content[0].text;
    assert.match(text, /- 未完了：粒子状物質フィルター（DPF、ディーゼル）/);
  } finally { await client.close(); await server.close(); }
});

test('evap: the simulated car reports its evaporative system vapor pressure', async () => {
  const { client, server } = await createClient('evap');
  try {
    const live = (await call(client, 'read_live_data', { pids: ['evap_vapor_pressure', 'evap_purge'] })).live_data;
    // A slight vacuum while the purge valve is open; not a leak result.
    assert.deepEqual(live.evap_vapor_pressure, { value: -180, unit: 'Pa' });
    assert.equal(live.evap_purge.unit, '%');
    const supported = await call(client, 'read_supported_pids');
    assert.ok(supported.supported_sensor_names.includes('evap_vapor_pressure'));
  } finally { await client.close(); await server.close(); }
  // The other scenarios do not answer PID 32.
  for (const scenario of ['catalyst', 'healthy', 'diesel']) {
    const other = await createClient(scenario);
    try {
      const live = (await call(other.client, 'read_live_data', { pids: ['evap_vapor_pressure'] })).live_data;
      assert.match(live.evap_vapor_pressure.error, /^No data/, scenario);
    } finally { await other.client.close(); await other.server.close(); }
  }
});

test('report adds the EVAP sensors only when an evaporative system code is present', async () => {
  const evap = await createClient('evap');
  try {
    const live = (await call(evap.client, 'read_diagnostic_report')).sections.read_live_data.data;
    assert.deepEqual(live.live_data.evap_vapor_pressure, { value: -180, unit: 'Pa' });
    assert.equal(live.live_data.evap_purge.unit, '%');
    assert.equal(live.live_data.rpm.unit, 'rpm', 'the default sensors are still read');
    assert.deepEqual(live.added_for_codes.codes, ['P0456']);
    assert.deepEqual(live.added_for_codes.sensors, ['evap_purge', 'evap_vapor_pressure']);
    assert.deepEqual(live.added_for_codes.not_answered, []);
    assert.match(live.added_for_codes.note, /does not confirm or rule out a leak/);
    // Sensors chosen by the caller are read exactly as asked.
    const chosen = (await call(evap.client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
    assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
    assert.equal('added_for_codes' in chosen, false);
  } finally { await evap.client.close(); await evap.server.close(); }
  // Without such a code the report is as it was (partial stores P0128, which adds other sensors).
  for (const scenario of ['partial', 'healthy']) {
    const other = await createClient(scenario);
    try {
      const live = (await call(other.client, 'read_diagnostic_report')).sections.read_live_data.data;
      if (scenario === 'healthy') assert.equal('added_for_codes' in live, false, scenario);
      assert.equal('evap_purge' in live.live_data, false, scenario);
      assert.equal('evap_vapor_pressure' in live.live_data, false, scenario);
    } finally { await other.client.close(); await other.server.close(); }
  }
});

test('report leaves out an added EVAP sensor the car does not answer', async () => {
  const mock = new MockTransport('evap');
  const transport = {
    describe: () => mock.describe(),
    open: () => mock.open(),
    close: () => mock.close(),
    sendRaw: async command => (command === '0132' ? 'NO DATA\r' : mock.sendRaw(command)),
  };
  const server = buildServer(new Elm327(transport), true);
  const client = new Client({ name: 'scenario-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const section = (await call(client, 'read_diagnostic_report')).sections.read_live_data;
    assert.equal(section.is_error, false);
    assert.equal('evap_vapor_pressure' in section.data.live_data, false);
    assert.equal(section.data.live_data.evap_purge.unit, '%');
    assert.deepEqual(section.data.added_for_codes.sensors, ['evap_purge']);
    assert.deepEqual(section.data.added_for_codes.not_answered, ['evap_vapor_pressure']);
  } finally { await client.close(); await server.close(); }
});

test('report adds the bank 2 fuel trims when a misfire code is present', async () => {
  const { client, server } = await createClient('misfire');
  try {
    const live = (await call(client, 'read_diagnostic_report')).sections.read_live_data.data;
    assert.equal(live.live_data.stft_b2.unit, '%');
    assert.equal(live.live_data.ltft_b2.unit, '%');
    assert.equal(live.live_data.stft_b1.unit, '%', 'the default sensors are still read');
    assert.deepEqual(live.added_for_codes.codes, ['P0301']);
    assert.deepEqual(live.added_for_codes.sensors, ['stft_b2', 'ltft_b2']);
    assert.deepEqual(live.added_for_codes.not_answered, []);
    assert.match(live.added_for_codes.note, /because a misfire code is present\. Fuel trims do not show which cylinder misfires/);
    assert.doesNotMatch(live.added_for_codes.note, /leak/);
    assert.equal('evap_purge' in live.live_data, false);
    // Sensors chosen by the caller are read exactly as asked.
    const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
    assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
    assert.equal('added_for_codes' in chosen, false);
  } finally { await client.close(); await server.close(); }
  // A catalyst code adds other sensors, not the bank 2 fuel trims.
  const catalyst = await createClient('catalyst');
  try {
    const live = (await call(catalyst.client, 'read_diagnostic_report')).sections.read_live_data.data;
    assert.equal(live.added_for_codes.sensors.includes('stft_b2'), false);
    assert.equal('stft_b2' in live.live_data, false);
  } finally { await catalyst.client.close(); await catalyst.server.close(); }
});

test('report adds the run time and the outside temperature when a thermostat code is present', async () => {
  // partial stores P0128 and does not answer ambient_temp.
  const { client, server } = await createClient('partial');
  try {
    const live = (await call(client, 'read_diagnostic_report')).sections.read_live_data.data;
    assert.deepEqual(live.live_data.run_time, { value: 640, unit: 's' });
    assert.equal('ambient_temp' in live.live_data, false);
    assert.deepEqual(live.live_data.coolant_temp, { value: 72, unit: 'degC' }, 'the default sensors are still read');
    assert.deepEqual(live.added_for_codes.codes, ['P0128']);
    assert.deepEqual(live.added_for_codes.sensors, ['run_time']);
    assert.deepEqual(live.added_for_codes.not_answered, ['ambient_temp']);
    assert.match(live.added_for_codes.note, /because a coolant warm-up or thermostat code is present\. .*does not show whether the thermostat is faulty/);
    assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims|catalyst/);
    const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
    assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
    assert.equal('added_for_codes' in chosen, false);
  } finally { await client.close(); await server.close(); }
  // Other coolant codes (a sensor circuit code, for example) add nothing.
  const mock = new MockTransport('healthy');
  const transport = {
    describe: () => mock.describe(),
    open: () => mock.open(),
    close: () => mock.close(),
    sendRaw: async command => (command === '03' ? '43 01 01 17\r' : mock.sendRaw(command)),
  };
  const other = buildServer(new Elm327(transport), true);
  const otherClient = new Client({ name: 'scenario-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([other.connect(b), otherClient.connect(a)]);
  try {
    const report = await call(otherClient, 'read_diagnostic_report');
    assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0117']);
    assert.equal('added_for_codes' in report.sections.read_live_data.data, false);
    assert.equal('run_time' in report.sections.read_live_data.data.live_data, false);
  } finally { await otherClient.close(); await other.close(); }
});

test('report adds the bank 1 oxygen sensor voltages when a bank 1 catalyst code is present', async () => {
  const { client, server } = await createClient('catalyst');
  try {
    const live = (await call(client, 'read_diagnostic_report')).sections.read_live_data.data;
    assert.equal(live.live_data.o2_b1s1_voltage.unit, 'V');
    assert.deepEqual(live.live_data.o2_b1s2_voltage, { value: 0.66, unit: 'V' });
    assert.equal(live.live_data.rpm.unit, 'rpm', 'the default sensors are still read');
    assert.deepEqual(live.added_for_codes.codes, ['P0420']);
    assert.deepEqual(live.added_for_codes.sensors, ['o2_b1s1_voltage', 'o2_b1s2_voltage', 'catalyst_temp_b1s1']);
    assert.deepEqual(live.live_data.catalyst_temp_b1s1, { value: 421, unit: 'degC' });
    // The simulated car answers one catalyst temperature (PID 3C) and not the other (PID 3E).
    assert.deepEqual(live.added_for_codes.not_answered, ['catalyst_temp_b1s2']);
    assert.equal('catalyst_temp_b1s2' in live.live_data, false);
    assert.match(live.added_for_codes.note, /because a bank 1 catalyst efficiency code is present\. .*does not show whether the catalyst is good or bad/);
    assert.match(live.added_for_codes.note, /calculated by the engine control rather than measured.*The exhaust system is very hot: do not touch it to check\./);
    assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims/);
    const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
    assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
    assert.equal('added_for_codes' in chosen, false);
  } finally { await client.close(); await server.close(); }
});

test('a wide-range upstream sensor is left out, and a bank 2 catalyst code on a one-bank engine lists its sensors as not answered', async () => {
  for (const [scenario, patch, check] of [
    // The upstream sensor does not answer PID 14 (a wide-range sensor reports lambda instead).
    ['catalyst', command => (command === '0114' ? 'NO DATA\r' : undefined), live => {
      assert.equal('o2_b1s1_voltage' in live.live_data, false);
      assert.equal(live.live_data.o2_b1s2_voltage.unit, 'V');
      assert.deepEqual(live.added_for_codes.sensors, ['o2_b1s2_voltage', 'catalyst_temp_b1s1']);
      assert.deepEqual(live.added_for_codes.not_answered, ['o2_b1s1_voltage', 'catalyst_temp_b1s2']);
    }],
    // Pending codes (mode 07): P0430, the bank 2 catalyst. This simulated car lists bank 1 sensors only (PID 13), so the two bank 2 names for that layout are asked for and not answered, like the bank 2 catalyst temperatures.
    ['healthy', command => (command === '07' ? '47 01 04 30\r' : undefined), live => {
      assert.deepEqual(live.added_for_codes.codes, ['P0430']);
      assert.deepEqual(live.added_for_codes.sensors, []);
      assert.deepEqual(live.added_for_codes.not_answered, ['catalyst_temp_b2s1', 'catalyst_temp_b2s2', 'o2_b2s1_voltage', 'o2_b2s2_voltage']);
      assert.equal('catalyst_temp_b1s1' in live.live_data, false, 'the bank 1 catalyst temperature is not read for a bank 2 code');
      assert.equal('o2_b2s1_voltage' in live.live_data, false);
      assert.equal('o2_b1s2_voltage' in live.live_data, false);
      assert.doesNotMatch(live.added_for_codes.note, /did not answer how it numbers/);
    }],
  ]) {
    const mock = new MockTransport(scenario);
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      sendRaw: async command => patch(command) ?? mock.sendRaw(command),
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      if (scenario === 'healthy') assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, ['P0430']);
      assert.equal(report.sections.read_live_data.is_error, false);
      check(report.sections.read_live_data.data);
    } finally { await client.close(); await server.close(); }
  }
});

test('report adds the voltage of a bank 1 oxygen sensor when a code for that sensor is present', async () => {
  for (const [patch, code, sensors, notAnswered] of [
    // Pending codes (mode 07): P0131, sensor 1. The simulated car has a switching sensor: it answers the voltage (PID 14), not the measured lambda (PID 24 or 34).
    [command => (command === '07' ? '47 01 01 31\r' : undefined), 'P0131', ['o2_b1s1_voltage'], ['o2_b1s1_lambda', 'o2_b1s1_lambda_pid34']],
    // P0141, the heater circuit of sensor 2: the lambda of sensor 1 is not asked for.
    [command => (command === '07' ? '47 01 01 41\r' : undefined), 'P0141', ['o2_b1s2_voltage'], []],
    // A car whose upstream sensor is a wide-range one: PID 14 does not answer, PID 24 answers lambda 1 (canned answer).
    [command => ({ '07': '47 01 01 31\r', '0114': 'NO DATA\r', '0124': '41 24 80 00 30 00\r' })[command], 'P0131', ['o2_b1s1_lambda'], ['o2_b1s1_voltage', 'o2_b1s1_lambda_pid34']],
    // The same car reporting sensor current instead: PID 34 answers, PID 24 does not.
    [command => ({ '07': '47 01 01 35\r', '0114': 'NO DATA\r', '0134': '41 34 80 00 80 00\r' })[command], 'P0135', ['o2_b1s1_lambda_pid34'], ['o2_b1s1_voltage', 'o2_b1s1_lambda']],
    // A car that answers none of them.
    [command => (command === '07' ? '47 01 01 31\r' : command === '0114' ? 'NO DATA\r' : undefined), 'P0131', [], ['o2_b1s1_voltage', 'o2_b1s1_lambda', 'o2_b1s1_lambda_pid34']],
  ]) {
    const mock = new MockTransport('healthy');
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      sendRaw: async command => patch(command) ?? mock.sendRaw(command),
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, [code]);
      const section = report.sections.read_live_data;
      assert.equal(section.is_error, false);
      const live = section.data;
      assert.deepEqual(live.added_for_codes.codes, [code]);
      assert.deepEqual(live.added_for_codes.sensors, sensors);
      assert.deepEqual(live.added_for_codes.not_answered, notAnswered);
      for (const name of ['o2_b1s1_voltage', 'o2_b1s2_voltage']) assert.equal(name in live.live_data, sensors.includes(name), name);
      for (const name of sensors) {
        if (name.includes('lambda')) assert.deepEqual(live.live_data[name], { value: 1, unit: 'lambda' });
        else assert.equal(live.live_data[name].unit, 'V');
      }
      for (const name of ['o2_b1s1_lambda', 'o2_b1s1_lambda_pid34']) assert.equal(name in live.live_data, sensors.includes(name), name);
      // Only the sensor 1 codes ask for the measured lambda, and say that a value near 1 does not rule out a problem.
      assert.equal(/near 1 does not rule out a problem/.test(live.added_for_codes.note), code !== 'P0141', code);
      assert.equal(live.live_data.rpm.unit, 'rpm', 'the default sensors are still read');
      assert.match(live.added_for_codes.note, /because a bank 1 sensor [12] oxygen sensor code is present\. .*does not show whether the sensor is faulty, .*heater circuit code \(P01(?:35|41)\) cannot be judged from the voltage/);
      assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims|catalyst is good|thermostat|air flow/);
      // Sensors chosen by the caller are read exactly as asked.
      const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
      assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
      assert.equal('added_for_codes' in chosen, false);
    } finally { await client.close(); await server.close(); }
  }
});

test('report adds the manifold and barometric pressure when a mass air flow sensor code is present', async () => {
  for (const [patch, sensors, notAnswered] of [
    // Pending codes (mode 07): P0101.
    [command => (command === '07' ? '47 01 01 01\r' : undefined), ['intake_map', 'baro'], []],
    // The same car without a manifold pressure sensor (PID 0B does not answer).
    [command => (command === '07' ? '47 01 01 01\r' : command === '010B' ? 'NO DATA\r' : undefined), ['baro'], ['intake_map']],
  ]) {
    const mock = new MockTransport('healthy');
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      sendRaw: async command => patch(command) ?? mock.sendRaw(command),
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, ['P0101']);
      const section = report.sections.read_live_data;
      assert.equal(section.is_error, false);
      const live = section.data;
      assert.deepEqual(live.added_for_codes.codes, ['P0101']);
      assert.deepEqual(live.added_for_codes.sensors, sensors);
      assert.deepEqual(live.added_for_codes.not_answered, notAnswered);
      assert.equal(live.live_data.baro.unit, 'kPa');
      assert.equal('intake_map' in live.live_data, sensors.includes('intake_map'));
      assert.equal(live.live_data.maf.unit, 'g/s', 'the default sensors are still read');
      assert.match(live.added_for_codes.note, /because a mass air flow sensor circuit code is present\. .*does not show whether the air flow sensor is faulty/);
      assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims|catalyst|thermostat/);
      // Sensors chosen by the caller are read exactly as asked.
      const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
      assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
      assert.equal('added_for_codes' in chosen, false);
    } finally { await client.close(); await server.close(); }
  }
});

test('report adds the commanded EGR and the EGR error when an exhaust gas recirculation code is present', async () => {
  for (const [patch, sensors, notAnswered] of [
    // Pending codes (mode 07): P0401. Canned answers for PID 2C (20 %) and 2D (0 %), so the test does not depend on the mock car having EGR.
    [command => ({ '07': '47 01 04 01\r', '012C': '41 2C 33\r', '012D': '41 2D 80\r' })[command], ['commanded_egr', 'egr_error'], []],
    // The same car without an EGR error value (PID 2D does not answer).
    [command => ({ '07': '47 01 04 01\r', '012C': '41 2C 33\r', '012D': 'NO DATA\r' })[command], ['commanded_egr'], ['egr_error']],
    // A car that reports neither value.
    [command => ({ '07': '47 01 04 01\r', '012C': 'NO DATA\r', '012D': 'NO DATA\r' })[command], [], ['commanded_egr', 'egr_error']],
  ]) {
    const mock = new MockTransport('healthy');
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      sendRaw: async command => patch(command) ?? mock.sendRaw(command),
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, ['P0401']);
      const section = report.sections.read_live_data;
      assert.equal(section.is_error, false);
      const live = section.data;
      assert.deepEqual(live.added_for_codes.codes, ['P0401']);
      assert.deepEqual(live.added_for_codes.sensors, sensors);
      assert.deepEqual(live.added_for_codes.not_answered, notAnswered);
      assert.equal('commanded_egr' in live.live_data, sensors.includes('commanded_egr'));
      assert.equal('egr_error' in live.live_data, sensors.includes('egr_error'));
      if (sensors.includes('commanded_egr')) assert.deepEqual(live.live_data.commanded_egr, { value: 20, unit: '%' });
      if (sensors.includes('egr_error')) assert.deepEqual(live.live_data.egr_error, { value: 0, unit: '%' });
      assert.equal(live.live_data.rpm.unit, 'rpm', 'the default sensors are still read');
      assert.match(live.added_for_codes.note, /because an exhaust gas recirculation \(EGR\) code is present\. .*does not show whether the EGR valve is faulty/);
      assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims|catalyst|thermostat|air flow|oxygen sensor/);
      // Sensors chosen by the caller are read exactly as asked.
      const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
      assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
      assert.equal('added_for_codes' in chosen, false);
    } finally { await client.close(); await server.close(); }
  }
});

test('report adds the fuel pressure values the car answers when a fuel pressure code is present', async () => {
  for (const [pending, patch, sensors, notAnswered] of [
    // Pending codes (mode 07): P0087. Canned answers so the test does not depend on what the mock car reports: PID 0A 300 kPa, PID 23 5000 kPa, PID 59 silent.
    ['P0087', command => ({ '07': '47 01 00 87\r', '010A': '41 0A 64\r', '0123': '41 23 01 F4\r', '0159': 'NO DATA\r' })[command], ['fuel_pressure', 'fuel_rail_pressure'], ['fuel_rail_abs_pressure']],
    // P0191, a fuel rail pressure sensor circuit code, on a car that answers only the absolute rail pressure.
    ['P0191', command => ({ '07': '47 01 01 91\r', '010A': 'NO DATA\r', '0123': 'NO DATA\r', '0159': '41 59 01 F4\r' })[command], ['fuel_rail_abs_pressure'], ['fuel_pressure', 'fuel_rail_pressure']],
    // A car that reports none of the three.
    ['P0094', command => ({ '07': '47 01 00 94\r', '010A': 'NO DATA\r', '0123': 'NO DATA\r', '0159': 'NO DATA\r' })[command], [], ['fuel_pressure', 'fuel_rail_pressure', 'fuel_rail_abs_pressure']],
  ]) {
    const mock = new MockTransport('healthy');
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      sendRaw: async command => patch(command) ?? mock.sendRaw(command),
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, [pending]);
      const section = report.sections.read_live_data;
      assert.equal(section.is_error, false);
      const live = section.data;
      assert.deepEqual(live.added_for_codes.codes, [pending]);
      assert.deepEqual(live.added_for_codes.sensors, sensors);
      assert.deepEqual(live.added_for_codes.not_answered, notAnswered);
      for (const name of ['fuel_pressure', 'fuel_rail_pressure', 'fuel_rail_abs_pressure']) assert.equal(name in live.live_data, sensors.includes(name), name);
      if (sensors.includes('fuel_pressure')) assert.deepEqual(live.live_data.fuel_pressure, { value: 300, unit: 'kPa' });
      if (sensors.includes('fuel_rail_pressure')) assert.deepEqual(live.live_data.fuel_rail_pressure, { value: 5000, unit: 'kPa' });
      if (sensors.includes('fuel_rail_abs_pressure')) assert.deepEqual(live.live_data.fuel_rail_abs_pressure, { value: 5000, unit: 'kPa' });
      assert.equal(live.live_data.rpm.unit, 'rpm', 'the default sensors are still read');
      assert.match(live.added_for_codes.note, /because a fuel pressure code is present\. .*does not show whether the pump, the regulator or the pressure sensor is faulty\. Fuel lines stay under pressure: do not loosen them to check\./);
      assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims|catalyst|thermostat|air flow|oxygen sensor|EGR/);
      // Sensors chosen by the caller are read exactly as asked.
      const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
      assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
      assert.equal('added_for_codes' in chosen, false);
    } finally { await client.close(); await server.close(); }
  }
});

test('report adds the throttle and pedal position values the car answers when a position sensor code is present', async () => {
  const names = ['relative_throttle', 'throttle_b', 'accelerator_pedal', 'accelerator_pedal_e'];
  for (const [pending, patch, sensors, notAnswered] of [
    // Pending codes (mode 07): P0121. Canned answers so the test does not depend on what the mock car reports: PID 45 and 49 answer 20 %, PID 47 and 4A are silent.
    ['P0121', command => ({ '07': '47 01 01 21\r', '0145': '41 45 33\r', '0147': 'NO DATA\r', '0149': '41 49 33\r', '014A': 'NO DATA\r' })[command], ['relative_throttle', 'accelerator_pedal'], ['throttle_b', 'accelerator_pedal_e']],
    // P0222, a sensor B circuit code, on a car that answers all four.
    ['P0222', command => ({ '07': '47 01 02 22\r', '0145': '41 45 33\r', '0147': '41 47 33\r', '0149': '41 49 33\r', '014A': '41 4A 33\r' })[command], names, []],
    // P0229, the last code of the range, on a car that reports none of the four.
    ['P0229', command => ({ '07': '47 01 02 29\r', '0145': 'NO DATA\r', '0147': 'NO DATA\r', '0149': 'NO DATA\r', '014A': 'NO DATA\r' })[command], [], names],
  ]) {
    const mock = new MockTransport('healthy');
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      sendRaw: async command => patch(command) ?? mock.sendRaw(command),
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, [pending]);
      const section = report.sections.read_live_data;
      assert.equal(section.is_error, false);
      const live = section.data;
      assert.deepEqual(live.added_for_codes.codes, [pending]);
      assert.deepEqual(live.added_for_codes.sensors, sensors);
      assert.deepEqual(live.added_for_codes.not_answered, notAnswered);
      for (const name of names) {
        assert.equal(name in live.live_data, sensors.includes(name), name);
        if (sensors.includes(name)) assert.deepEqual(live.live_data[name], { value: 20, unit: '%' });
      }
      assert.equal(live.live_data.throttle.unit, '%', 'the default sensors are still read');
      assert.match(live.added_for_codes.note, /because a throttle or accelerator pedal position sensor code is present\. .*does not show whether a sensor, the wiring or the throttle body is faulty\. Do not operate the pedal to check while the car is moving\./);
      assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims|catalyst|thermostat|air flow|oxygen sensor|EGR|Fuel lines/);
      // Sensors chosen by the caller are read exactly as asked.
      const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
      assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
      assert.equal('added_for_codes' in chosen, false);
    } finally { await client.close(); await server.close(); }
  }
});

test('report adds the outside temperature when an intake air temperature sensor code is present', async () => {
  for (const [pending, patch, sensors, notAnswered] of [
    // Pending codes (mode 07): P0113. Canned answers so the test does not depend on what the mock car reports: PID 46 answers 26 degC.
    ['P0113', command => ({ '07': '47 01 01 13\r', '0146': '41 46 42\r' })[command], ['ambient_temp'], []],
    // P0110, the first code of the range, on a car that does not report the outside temperature.
    ['P0110', command => ({ '07': '47 01 01 10\r', '0146': 'NO DATA\r' })[command], [], ['ambient_temp']],
    // P0114, the last code of the range.
    ['P0114', command => ({ '07': '47 01 01 14\r', '0146': '41 46 42\r' })[command], ['ambient_temp'], []],
    // P0115, a coolant temperature sensor circuit code just outside the range, adds nothing.
    ['P0115', command => ({ '07': '47 01 01 15\r', '0146': '41 46 42\r' })[command], null, null],
  ]) {
    const mock = new MockTransport('healthy');
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      sendRaw: async command => patch(command) ?? mock.sendRaw(command),
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, [pending]);
      const section = report.sections.read_live_data;
      assert.equal(section.is_error, false);
      const live = section.data;
      assert.equal(live.live_data.intake_air_temp.unit, 'degC', 'the default sensors are still read');
      if (sensors === null) {
        assert.equal('added_for_codes' in live, false, pending);
        assert.equal('ambient_temp' in live.live_data, false, pending);
        continue;
      }
      assert.deepEqual(live.added_for_codes.codes, [pending]);
      assert.deepEqual(live.added_for_codes.sensors, sensors);
      assert.deepEqual(live.added_for_codes.not_answered, notAnswered);
      assert.equal('ambient_temp' in live.live_data, sensors.length === 1, pending);
      if (sensors.length === 1) assert.deepEqual(live.live_data.ambient_temp, { value: 26, unit: 'degC' });
      assert.match(live.added_for_codes.note, /because an intake air temperature sensor circuit code is present\. .*does not show whether the intake air temperature sensor or its wiring is faulty\./);
      assert.doesNotMatch(live.added_for_codes.note, /leak|misfire|fuel trims|catalyst|thermostat|air flow|oxygen sensor|EGR|Fuel lines|pedal/);
      // Sensors chosen by the caller are read exactly as asked.
      const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
      assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
      assert.equal('added_for_codes' in chosen, false);
    } finally { await client.close(); await server.close(); }
  }
});

test('a bank 2 oxygen sensor code adds the voltage of that sensor, named for the oxygen sensor layout', async () => {
  for (const [label, pending, patch, sensors, notAnswered, check] of [
    // P0151, sensor 1 of bank 2. The simulated two-bank engine lists its oxygen sensors with PID 13.
    ['P0151 with PID 13', '47 01 01 51\r', () => undefined, ['o2_b2s1_voltage'], [], (added, live, sent) => {
      assert.equal(live.o2_b2s1_voltage.unit, 'V');
      assert.equal('o2_b2s2_voltage' in live, false);
      assert.equal(['0116', '0117', '0119'].some(command => sent.includes(command)), false, 'only the sensor of the code is asked for');
      assert.match(added.note, /because a misfire code and a bank 2 sensor 1 oxygen sensor code is present\..*does not show whether the sensor is faulty, a heater circuit code \(P0155\) cannot be judged from the voltage/);
    }],
    // P0161, the heater circuit of sensor 2, on a car that lists its oxygen sensors with PID 1D: bank 2 sensor 2 is PID 17 there.
    ['P0161 with PID 1D', '47 01 01 61\r', command => ({ '0113': 'NO DATA\r', '011D': '41 1D 0F\r', '0117': '41 17 88 FF\r' })[command], ['o2_b2s2_voltage_pid17'], [], (added, live, sent) => {
      assert.deepEqual(live.o2_b2s2_voltage_pid17, { value: 0.68, unit: 'V' });
      assert.equal(['0116', '0118', '0119'].some(command => sent.includes(command)), false);
      assert.match(added.note, /a heater circuit code \(P0161\) cannot be judged from the voltage/);
    }],
    // The sensor does not answer (for example a wide-range upstream sensor): listed, not shown as an error.
    ['P0151 not answered', '47 01 01 51\r', command => (command === '0118' ? 'NO DATA\r' : undefined), [], ['o2_b2s1_voltage'], (added, live) => {
      assert.equal('o2_b2s1_voltage' in live, false);
    }],
    // Neither layout PID answers: the sensor is not asked for, and the note says why.
    ['P0151 with unknown layout', '47 01 01 51\r', command => ({ '0113': 'NO DATA\r', '011D': 'NO DATA\r' })[command], [], [], (added, live, sent) => {
      assert.equal(['0116', '0117', '0118', '0119'].some(command => sent.includes(command)), false);
      assert.match(added.note, /did not answer how it numbers its oxygen sensors \(PID 13 or 1D\), so the bank 2 oxygen sensor voltages were not asked for\.$/);
    }],
  ]) {
    const mock = new MockTransport('misfire');
    const sent = [];
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      // The pending code (mode 07) is the one under test; the stored misfire code of this scenario stays and adds the bank 2 fuel trims as usual.
      sendRaw: async command => { sent.push(command); return command === '07' ? pending : patch(command) ?? mock.sendRaw(command); },
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.equal(report.sections.read_live_data.is_error, false, label);
      const added = report.sections.read_live_data.data.added_for_codes;
      assert.deepEqual(added.codes, ['P0301', label.slice(0, 5)], label);
      assert.deepEqual(added.sensors, ['stft_b2', 'ltft_b2', ...sensors], label);
      assert.deepEqual(added.not_answered, notAnswered, label);
      check(added, report.sections.read_live_data.data.live_data, sent);
    } finally { await client.close(); await server.close(); }
  }
});

test('a bank 2 catalyst code adds the bank 2 oxygen sensor voltages named for the oxygen sensor layout', async () => {
  for (const [label, patch, check] of [
    // The simulated two-bank engine lists its oxygen sensors with PID 13.
    ['PID 13', () => undefined, (added, live, sent) => {
      assert.deepEqual(added.codes, ['P0301', 'P0430']);
      assert.deepEqual(added.sensors, ['stft_b2', 'ltft_b2', 'o2_b2s1_voltage', 'o2_b2s2_voltage']);
      assert.deepEqual(added.not_answered, ['catalyst_temp_b2s1', 'catalyst_temp_b2s2']);
      assert.equal(live.o2_b2s1_voltage.unit, 'V');
      assert.deepEqual(live.o2_b2s2_voltage, { value: 0.68, unit: 'V' });
      assert.equal(sent.includes('0116') || sent.includes('0117'), false, 'the PID 1D names are not asked for');
      assert.match(added.note, /because a misfire code and a bank 2 catalyst efficiency code is present\. .*does not show whether the catalyst is good or bad/);
    }],
    // A car that lists its oxygen sensors with PID 1D: bank 2 is PID 16 and 17 there.
    // It also answers the first bank 2 catalyst temperature (PID 3D, canned answer: 410 degC) and not the second (PID 3F).
    ['PID 1D', command => ({ '0113': 'NO DATA\r', '011D': '41 1D 0F\r', '0116': '41 16 5A FF\r', '0117': '41 17 88 FF\r', '013D': '41 3D 11 94\r' })[command], (added, live, sent) => {
      assert.deepEqual(added.sensors, ['stft_b2', 'ltft_b2', 'catalyst_temp_b2s1', 'o2_b2s1_voltage_pid16', 'o2_b2s2_voltage_pid17']);
      assert.deepEqual(added.not_answered, ['catalyst_temp_b2s2']);
      assert.deepEqual(live.catalyst_temp_b2s1, { value: 410, unit: 'degC' });
      assert.match(added.note, /The exhaust system is very hot: do not touch it to check\./);
      assert.deepEqual(live.o2_b2s1_voltage_pid16, { value: 0.45, unit: 'V' });
      assert.deepEqual(live.o2_b2s2_voltage_pid17, { value: 0.68, unit: 'V' });
      assert.equal(sent.includes('0118') || sent.includes('0119'), false, 'the PID 13 names are not asked for');
    }],
    // Neither layout PID answers: no bank 2 oxygen sensor is asked for, and the note says why.
    ['unknown', command => ({ '0113': 'NO DATA\r', '011D': 'NO DATA\r' })[command], (added, live, sent) => {
      assert.deepEqual(added.sensors, ['stft_b2', 'ltft_b2']);
      assert.deepEqual(added.not_answered, ['catalyst_temp_b2s1', 'catalyst_temp_b2s2']);
      assert.equal(['0116', '0117', '0118', '0119'].some(command => sent.includes(command)), false);
      assert.match(added.note, /did not answer how it numbers its oxygen sensors \(PID 13 or 1D\), so the bank 2 oxygen sensor voltages were not asked for\.$/);
    }],
  ]) {
    const mock = new MockTransport('misfire');
    const sent = [];
    const transport = {
      describe: () => mock.describe(),
      open: () => mock.open(),
      close: () => mock.close(),
      // Pending codes (mode 07): P0430, the bank 2 catalyst.
      sendRaw: async command => { sent.push(command); return command === '07' ? '47 01 04 30\r' : patch(command) ?? mock.sendRaw(command); },
    };
    const server = buildServer(new Elm327(transport), true);
    const client = new Client({ name: 'scenario-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const report = await call(client, 'read_diagnostic_report');
      assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, ['P0430'], label);
      assert.equal(report.sections.read_live_data.is_error, false, label);
      check(report.sections.read_live_data.data.added_for_codes, report.sections.read_live_data.data.live_data, sent);
    } finally { await client.close(); await server.close(); }
  }
});

test('report adds the bank 2 fuel trims when a lean or rich mixture code is present', async () => {
  const { client, server } = await createClient('lean');
  try {
    const live = (await call(client, 'read_diagnostic_report')).sections.read_live_data.data;
    assert.equal(live.live_data.stft_b2.unit, '%');
    assert.equal(live.live_data.ltft_b2.unit, '%');
    assert.equal(live.live_data.stft_b1.unit, '%', 'the default sensors are still read');
    assert.deepEqual(live.added_for_codes.codes, ['P0171']);
    // The simulated lean car has a wide-range upstream sensor: it answers the measured lambda with PID 24, not PID 34.
    assert.deepEqual(live.added_for_codes.sensors, ['stft_b2', 'ltft_b2', 'o2_b1s1_lambda']);
    assert.deepEqual(live.added_for_codes.not_answered, ['o2_b1s1_lambda_pid34']);
    assert.equal(live.live_data.o2_b1s1_lambda.unit, 'lambda');
    assert.equal('o2_b1s1_lambda_pid34' in live.live_data, false);
    assert.match(live.added_for_codes.note, /because a lean or rich mixture code is present\. Bank 2 fuel trims are read to compare with bank 1; the comparison does not identify the cause/);
    assert.match(live.added_for_codes.note, /a value near 1 does not rule out a problem, and one reading does not show whether the sensor is faulty or what the cause is\./);
    assert.doesNotMatch(live.added_for_codes.note, /leak|misfire/);
    const chosen = (await call(client, 'read_diagnostic_report', { pids: ['rpm'] })).sections.read_live_data.data;
    assert.deepEqual(Object.keys(chosen.live_data), ['rpm']);
    assert.equal('added_for_codes' in chosen, false);
  } finally { await client.close(); await server.close(); }
});

test('a misfire code and a rich mixture code together read the bank 2 fuel trims once', async () => {
  const mock = new MockTransport('misfire');
  const sent = [];
  const transport = {
    describe: () => mock.describe(),
    open: () => mock.open(),
    close: () => mock.close(),
    // Pending codes (mode 07): one rich mixture code, P0175.
    sendRaw: async command => { sent.push(command); return command === '07' ? '47 01 01 75\r' : mock.sendRaw(command); },
  };
  const server = buildServer(new Elm327(transport), true);
  const client = new Client({ name: 'scenario-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const report = await call(client, 'read_diagnostic_report');
    assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, ['P0175']);
    const added = report.sections.read_live_data.data.added_for_codes;
    assert.deepEqual(added.codes, ['P0301', 'P0175']);
    assert.deepEqual(added.sensors, ['stft_b2', 'ltft_b2']);
    assert.deepEqual(added.not_answered, []);
    assert.match(added.note, /because a misfire code and a lean or rich mixture code is present\./);
    assert.equal(sent.filter(command => command === '0108').length, 1, 'bank 2 short term trim is asked for once');
  } finally { await client.close(); await server.close(); }
});

test('report leaves out the bank 2 fuel trims on an engine with one bank', async () => {
  const mock = new MockTransport('misfire');
  const transport = {
    describe: () => mock.describe(),
    open: () => mock.open(),
    close: () => mock.close(),
    sendRaw: async command => (command === '0108' || command === '0109' ? 'NO DATA\r' : mock.sendRaw(command)),
  };
  const server = buildServer(new Elm327(transport), true);
  const client = new Client({ name: 'scenario-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const section = (await call(client, 'read_diagnostic_report')).sections.read_live_data;
    assert.equal(section.is_error, false);
    assert.equal('stft_b2' in section.data.live_data, false);
    assert.equal('ltft_b2' in section.data.live_data, false);
    assert.deepEqual(section.data.added_for_codes.sensors, []);
    assert.deepEqual(section.data.added_for_codes.not_answered, ['stft_b2', 'ltft_b2']);
  } finally { await client.close(); await server.close(); }
});

test('an EVAP code and a misfire code together add both groups of sensors', async () => {
  const mock = new MockTransport('evap');
  const transport = {
    describe: () => mock.describe(),
    open: () => mock.open(),
    close: () => mock.close(),
    // Pending codes (mode 07): one misfire code, P0302.
    sendRaw: async command => (command === '07' ? '47 01 03 02\r' : mock.sendRaw(command)),
  };
  const server = buildServer(new Elm327(transport), true);
  const client = new Client({ name: 'scenario-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const report = await call(client, 'read_diagnostic_report');
    assert.deepEqual(report.sections.read_dtcs.data.pending_dtcs, ['P0302']);
    const added = report.sections.read_live_data.data.added_for_codes;
    assert.deepEqual(added.codes, ['P0456', 'P0302']);
    assert.deepEqual(added.sensors, ['evap_purge', 'evap_vapor_pressure', 'stft_b2', 'ltft_b2']);
    assert.match(added.note, /because an evaporative system code and a misfire code is present\. One reading does not confirm or rule out a leak\. Fuel trims do not show/);
  } finally { await client.close(); await server.close(); }
});
