import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';

async function session(responses = {}) {
  const mock = new MockTransport();
  const commands = [];
  const transport = {
    describe: () => 'serial:/private-device',
    open: () => mock.open(),
    close: () => mock.close(),
    sendRaw: async command => {
      commands.push(command);
      return responses[command] ?? mock.sendRaw(command);
    },
  };
  const server = buildServer(new Elm327(transport), true);
  const client = new Client({ name: 'report-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return { client, server, commands };
}

test('report combines existing readers with timestamps, structured data and no VIN request', async () => {
  const { client, server, commands } = await session();
  try {
    const tools = await client.listTools();
    assert.equal(tools.tools.find(tool => tool.name === 'read_diagnostic_report').annotations.readOnlyHint, true);
    const response = await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
    const report = JSON.parse(response.content[0].text);
    assert.deepEqual(response.structuredContent, report);
    assert.equal(report.schema_version, 1);
    assert.equal(report.simulated, true);
    assert.deepEqual(Object.keys(report.sections), ['read_dtcs', 'read_permanent_dtcs', 'read_freeze_frame', 'read_live_data', 'read_readiness']);
    assert.deepEqual(report.sections.read_permanent_dtcs.data.permanent_dtcs, ['P0420']);
    assert(commands.includes('0A'));
    assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0420']);
    assert.equal(report.sections.read_freeze_frame.data.freeze_frame.conditions.rpm.value, 2210);
    assert.equal(report.sections.read_live_data.data.live_data.coolant_temp.value, 89);
    assert.equal(report.sections.read_readiness.data.readiness_monitors.catalyst, 'complete');
    assert(Number.isFinite(Date.parse(report.started_at)));
    assert(Number.isFinite(Date.parse(report.completed_at)));
    for (const section of Object.values(report.sections)) {
      assert.equal(section.is_error, false);
      assert(Date.parse(section.collected_at) >= Date.parse(report.started_at));
      assert(Date.parse(section.collected_at) <= Date.parse(report.completed_at));
      assert.equal('source' in section.data, false);
    }
    assert(!response.content[0].text.includes('private-device'));
    assert(!response.content[0].text.includes('1HGFC2F56GA000042'));
    assert(!commands.includes('0902'));
    assert(!commands.includes('04'));
  } finally { await client.close(); await server.close(); }
});

test('a slow car: the report ends before programs give up, and says what it has not read', async () => {
  const mock = new MockTransport();
  let time = 0;
  const asked = [];
  // Three seconds for each answer. With the 40 requests of a whole report that would be two minutes.
  const transport = {
    describe: () => 'serial:/private-device', open: () => mock.open(), close: () => mock.close(),
    sendRaw: async command => {
      if (!command.startsWith('AT')) { time += 3000; asked.push([command, time]); }
      return mock.sendRaw(command);
    },
  };
  const server = buildServer(new Elm327(transport), true, { now: () => time, reportDir: null });
  const client = new Client({ name: 'report-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const progress = [];
    const { structuredContent: report } = await client.callTool({ name: 'read_diagnostic_report', arguments: {} }, undefined, { onprogress: p => progress.push(p) });
    assert.ok(time > 45000 && time < 55000, `${time} ms, last request ${asked.at(-1)}`);
    assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0420']);
    const live = Object.values(report.sections.read_live_data.data.live_data);
    assert.ok(live.some(v => 'value' in v) && live.some(v => /^Not read: .* 45 seconds/.test(v.error)), JSON.stringify(live));
    assert.deepEqual(report.sections.read_live_data.data.added_for_codes.not_answered, [], 'a sensor that nobody asked for has not failed to answer');
    assert.equal(report.sections.read_readiness.is_error, true);
    assert.match(report.sections.read_readiness.data.error, /^Not read: .*Read this part on its own\.$/);
    assert.match((await client.callTool({ name: 'format_diagnostic_report', arguments: { language: 'ja' } })).content[0].text, /取得できず（時間がかかったため途中で打ち切りました）/);
    // Clients can show what is being read, and wait longer while something happens.
    assert.deepEqual(progress.map(p => [p.progress, p.total]), [[1, 5], [2, 5], [3, 5], [4, 5], [5, 5]]);
    assert.equal(progress[0].message, 'Reading trouble codes (1 of 5)');
  } finally { await client.close(); await server.close(); }
});

/** A report of the simulated car; `each` is called before every request to it. */
async function reportWith(each, deps = {}) {
  const mock = new MockTransport();
  const transport = { describe: () => 'serial:/private-device', open: () => mock.open(), close: () => mock.close(), sendRaw: async command => { if (!command.startsWith('AT')) each(command); return mock.sendRaw(command); } };
  const server = buildServer(new Elm327(transport), true, { reportDir: null, ...deps });
  const client = new Client({ name: 'report-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try { return (await client.callTool({ name: 'read_diagnostic_report', arguments: {} })).structuredContent.sections; } finally { await client.close(); await server.close(); }
}

test('the freeze frame, which takes the most requests, also ends when the time is over', async () => {
  let time = 0;
  const sections = await reportWith(() => { time += 5000; }, { now: () => time });
  assert.ok(time > 45000 && time < 60000, `${time} ms`);
  const { dtc, conditions } = sections.read_freeze_frame.data.freeze_frame;
  assert.equal(dtc, 'P0420');
  assert.ok(Object.values(conditions).some(v => 'value' in v) && Object.values(conditions).some(v => /^Not read: /.test(v.error)), JSON.stringify(conditions));
});

test('a report is not cut when the computer sets its clock meanwhile', async t => {
  const real = Date.now;
  t.after(() => { Date.now = real; });
  let requests = 0;
  const sections = await reportWith(() => { if (++requests === 6) Date.now = () => real() + 3600000; });
  assert.ok(requests > 20 && Object.values(sections).every(({ is_error }) => !is_error), JSON.stringify(sections).slice(0, 300));
  assert.ok(Object.values(sections.read_live_data.data.live_data).every(v => 'value' in v));
});

test('report selects requested live sensors and keeps unknown names visible', async () => {
  const { client, server, commands } = await session();
  try {
    const { tools } = await client.listTools();
    const reportTool = tools.find(tool => tool.name === 'read_diagnostic_report');
    assert.equal(reportTool.inputSchema.properties.pids.type, 'array');
    assert.equal(reportTool.inputSchema.properties.pids.items.type, 'string');
    assert(!reportTool.inputSchema.required?.includes('pids'));
    assert.equal(reportTool.annotations.readOnlyHint, true);

    const response = await client.callTool({
      name: 'read_diagnostic_report',
      arguments: { pids: [' RPM ', 'coolant_temp', 'not_a_sensor'] },
    });
    const report = JSON.parse(response.content[0].text);
    assert.deepEqual(response.structuredContent, report);
    assert.equal(report.simulated, true);
    assert.deepEqual(Object.keys(report.sections.read_live_data.data.live_data), ['rpm', 'coolant_temp', 'not_a_sensor']);
    assert(Number.isFinite(report.sections.read_live_data.data.live_data.rpm.value));
    assert.equal(report.sections.read_live_data.data.live_data.rpm.unit, 'rpm');
    assert.equal(report.sections.read_live_data.data.live_data.coolant_temp.value, 89);
    assert.match(report.sections.read_live_data.data.live_data.not_a_sensor.error, /Unknown sensor name "not_a_sensor"/);
    assert.equal('value' in report.sections.read_live_data.data.live_data.not_a_sensor, false);
    assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0420']);
    assert.equal(report.sections.read_freeze_frame.data.freeze_frame.conditions.rpm.value, 2210);
    assert.equal(report.sections.read_readiness.data.readiness_monitors.catalyst, 'complete');
    assert(commands.includes('010C') && commands.includes('0105'));
    assert(!commands.includes('010D') && !commands.includes('0104'));
    assert(!commands.includes('0902') && !commands.includes('04'));
  } finally { await client.close(); await server.close(); }
});

test('a report says how far the car was driven since its codes were cleared, if the car counts that', async () => {
  const read = async (responses, args = {}) => {
    const { client, server, commands } = await session(responses);
    try {
      const report = JSON.parse((await client.callTool({ name: 'read_diagnostic_report', arguments: args })).content[0].text);
      return { live: report.sections.read_live_data.data.live_data, commands };
    } finally {
      await client.close();
      await server.close();
    }
  };
  const { live } = await read();
  assert.deepEqual([live.warmups_since_clear, live.distance_since_clear], [{ value: 18, unit: 'count' }, { value: 350, unit: 'km' }]);
  // Many older cars do not count it: then nothing is missing, and the other values are there.
  const older = (await read({ '0130': 'NO DATA\r', '0131': 'NO DATA\r' })).live;
  assert(!('warmups_since_clear' in older) && !('distance_since_clear' in older));
  assert.equal(older.coolant_temp.value, 89);
  // A damaged answer, no time left and a broken connection are no such car: then something is missing.
  const damaged = (await read({ '0131': '41 31 0\r' })).live;
  assert.ok(damaged.distance_since_clear.error, JSON.stringify(damaged.distance_since_clear));
  let time = 0, gone = false;
  const late = await reportWith(command => { if (command === '0130') time = 46_000; }, { now: () => time });
  assert.match(late.read_live_data.data.live_data.distance_since_clear.error, /^Not read: /);
  const broke = await reportWith(command => { gone ||= command === '0130'; if (gone) throw new Error('The connection to the adapter was closed'); });
  assert.ok(broke.read_live_data.data.live_data.distance_since_clear.error, JSON.stringify(broke.read_live_data.data).slice(0, 600));
  // Whoever names the sensors gets only these.
  const named = await read({}, { pids: ['rpm'] });
  assert.deepEqual(Object.keys(named.live), ['rpm']);
  assert(!named.commands.includes('0130') && !named.commands.includes('0131'));
});

test('the report description names every code group that adds sensors, and the result says what one reading cannot show', async () => {
  // [a code of the group, its name in the description, its caution in the result]
  for (const [code, name, caution] of [
    ['P0442', /evaporative system/, /does not confirm or rule out a leak/],
    ['P0301', /misfire/, /do not show which cylinder misfires, and only engines with two cylinder banks report bank 2/],
    ['P0171', /lean or rich mixture/, /comparison does not identify the cause.* a value near 1 does not rule out a problem/],
    ['P0174', /lean or rich mixture/, /comparison does not identify the cause/],
    ['P0420', /catalyst efficiency/, /does not show whether the catalyst is good or bad.* The exhaust system is very hot: do not touch it/],
    ['P0430', /catalyst efficiency/, /does not show whether the catalyst is good or bad.* The exhaust system is very hot: do not touch it/],
    ['P0128', /coolant warm-up or thermostat/, /expected shortly after a cold start, and one reading does not show whether the thermostat is faulty/],
    ['P0102', /mass air flow sensor/, /does not show whether the air flow sensor is faulty/],
    ['P0131', /oxygen sensor/, /does not show whether the sensor is faulty, a heater circuit code \(P0135\) cannot be judged from the voltage/],
    ['P0137', /oxygen sensor/, /does not show whether the sensor is faulty, and a heater circuit code \(P0141\) cannot be judged from the voltage/],
    ['P0151', /oxygen sensor/, /does not show whether the sensor is faulty, a heater circuit code \(P0155\) cannot be judged from the voltage/],
    ['P0157', /oxygen sensor/, /does not show whether the sensor is faulty, a heater circuit code \(P0161\) cannot be judged from the voltage/],
    ['P0401', /exhaust gas recirculation \(EGR\)/, /does not show whether the EGR valve is faulty/],
    ['P0087', /fuel pressure/, /does not show whether the pump, the regulator or the pressure sensor is faulty\. Fuel lines stay under pressure: do not loosen them/],
    ['P0121', /throttle or accelerator pedal position/, /does not show whether a sensor, the wiring or the throttle body is faulty\. Do not operate the pedal to check while the car is moving/],
    ['P0113', /intake air temperature/, /does not show whether the intake air temperature sensor or its wiring is faulty/],
  ]) {
    const { client, server } = await session({ '03': `43 01 ${code.slice(1, 3)} ${code.slice(3)}\r`, '07': '47 00\r', '0A': '4A 00\r' });
    try {
      const { description } = (await client.listTools()).tools.find(tool => tool.name === 'read_diagnostic_report');
      assert.match(description, name, code);
      const response = await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
      const { added_for_codes: added } = JSON.parse(response.content[0].text).sections.read_live_data.data;
      assert.deepEqual(added.codes, [code]);
      assert.ok(added.sensors.length + added.not_answered.length > 0, code);
      assert.match(added.note, caution, code);
    } finally { await client.close(); await server.close(); }
  }
});

test('omitted and empty live sensor selections use the same defaults', async () => {
  const { client, server } = await session();
  try {
    const omitted = await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
    const empty = await client.callTool({ name: 'read_diagnostic_report', arguments: { pids: [] } });
    const defaultValues = JSON.parse(omitted.content[0].text).sections.read_live_data.data.live_data;
    const emptyValues = JSON.parse(empty.content[0].text).sections.read_live_data.data.live_data;
    // Live mock RPM and airflow vary between reads, just like real measurements.
    assert.deepEqual(Object.keys(emptyValues), Object.keys(defaultValues));
    for (const name of Object.keys(defaultValues)) {
      assert.equal(emptyValues[name].unit, defaultValues[name].unit);
    }
    assert.ok(Object.keys(defaultValues).length > 2);
  } finally { await client.close(); await server.close(); }
});

test('one failed reader remains visible while subsequent report sections are collected', async () => {
  const { client, server, commands } = await session({ '020200': 'CAN ERROR' });
  try {
    const response = await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
    const report = JSON.parse(response.content[0].text);
    assert.equal(report.sections.read_freeze_frame.is_error, true);
    assert.match(report.sections.read_freeze_frame.data.error, /CAN ERROR/);
    assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0420']);
    assert.equal(report.sections.read_live_data.is_error, false);
    assert.equal(report.sections.read_live_data.data.live_data.coolant_temp.value, 89);
    assert.equal(report.sections.read_readiness.data.readiness_monitors.catalyst, 'complete');
    assert(commands.includes('010C'));
  } finally { await client.close(); await server.close(); }
});

test('report preserves unknown code lists and per-sensor errors', async () => {
  const { client, server } = await session({
    ATDPN: 'A3', '0101': '41 01 00 07 E5 04', '03': 'NO DATA', '07': 'NO DATA', '010C': 'NO DATA', '020200': 'NO DATA',
  });
  try {
    const response = await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
    const report = JSON.parse(response.content[0].text);
    assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, [], 'the car itself counts 0 codes');
    assert.equal(report.sections.read_dtcs.data.pending_dtcs, null);
    assert.equal(report.sections.read_freeze_frame.data.freeze_frame, null);
    assert.match(report.sections.read_freeze_frame.data.note, /unavailable/);
    assert.match(report.sections.read_live_data.data.live_data.rpm.error, /No data/);
    assert.equal('value' in report.sections.read_live_data.data.live_data.rpm, false);
    assert.equal(report.sections.read_live_data.data.live_data.coolant_temp.value, 89);
  } finally { await client.close(); await server.close(); }
});

test('a car without permanent code support keeps the report usable', async () => {
  for (const answer of ['NO DATA', '7F 0A 11']) {
    const { client, server } = await session({ '0A': answer });
    try {
      const response = await client.callTool({ name: 'read_diagnostic_report', arguments: {} });
      const report = JSON.parse(response.content[0].text);
      assert.equal(report.sections.read_permanent_dtcs.is_error, false, answer);
      assert.equal(report.sections.read_permanent_dtcs.data.permanent_dtcs, null, answer);
      assert.match(report.sections.read_permanent_dtcs.data.note, /not a confirmed empty list/, answer);
      assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0420'], answer);
      assert.equal(report.sections.read_readiness.is_error, false, answer);
    } finally { await client.close(); await server.close(); }
  }
});

test('read_live_data maps other names and says which name it used', async () => {
  const { client, server } = await session();
  try {
    const data = JSON.parse((await client.callTool({ name: 'read_live_data', arguments: { pids: ['speed', 'vehicle_speed', '水温', 'coolant_tmp'] } })).content[0].text);
    assert.deepEqual(Object.keys(data.live_data), ['vehicle_speed', 'coolant_temp', 'coolant_tmp']);
    assert.deepEqual(data.names_used, { speed: 'vehicle_speed', 水温: 'coolant_temp' });
    assert.match(data.live_data.coolant_tmp.error, /Did you mean: coolant_temp\?/);
    assert.doesNotMatch(data.live_data.coolant_tmp.error, /engine_load, coolant_temp, stft_b1/, 'no full list in every error');
  } finally { await client.close(); await server.close(); }
});
