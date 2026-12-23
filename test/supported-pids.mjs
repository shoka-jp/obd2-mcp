import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport, mockPidNames } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';

async function session(t, responses = {}, name) {
  const mock = new MockTransport();
  const commands = [];
  const transport = {
    describe: () => name ?? mock.describe(), open: () => mock.open(), close: () => mock.close(),
    sendRaw: async command => {
      commands.push(command);
      if (responses[command] instanceof Error) throw responses[command];
      return responses[command] ?? mock.sendRaw(command);
    },
  };
  const server = buildServer(new Elm327(transport), true);
  const client = new Client({ name: 'support-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  const read = async () => {
    const response = await client.callTool({ name: 'read_supported_pids', arguments: {} });
    return { response, data: JSON.parse(response.content[0].text) };
  };
  return { client, commands, read };
}

test('mock discovery advertises implemented sensors using only support queries', async t => {
  const { client, commands, read } = await session(t);
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'read_supported_pids');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  const { response, data } = await read();
  assert(!response.isError);
  assert.equal(data.complete, true);
  assert.equal(data.simulated, true);
  assert.equal(data.mode, '01');
  assert.equal(data.pid_range, '01-C0');
  assert(Number.isFinite(Date.parse(data.collected_at)));
  // The catalyst car is a port-injected petrol car without EGR or a hybrid battery, and it does not
  // report a second throttle sensor, ethanol content, rail pressure, injection timing or torque. Its
  // upstream oxygen sensor is a switching one (PID 14), so the wide-range PIDs 24 and 34 are absent.
  // It answers one catalyst temperature (PID 3C); the other three locations (3D, 3E, 3F) are absent,
  // and so is the evaporative system vapor pressure (PID 32).
  const absent = [
    'fuel_pressure', 'o2_b2s1_voltage_pid16', 'o2_b2s2_voltage_pid17', 'o2_b2s1_voltage', 'o2_b2s2_voltage', 'fuel_rail_pressure', 'o2_b1s1_lambda', 'o2_b2s1_lambda_pid26', 'o2_b2s1_lambda', 'commanded_egr', 'egr_error', 'evap_vapor_pressure', 'o2_b1s1_lambda_pid34', 'o2_b2s1_lambda_pid36', 'o2_b2s1_lambda_pid38', 'catalyst_temp_b2s1', 'catalyst_temp_b1s2', 'catalyst_temp_b2s2', 'throttle_b', 'ethanol_percent', 'fuel_rail_abs_pressure',
    'relative_accelerator_pedal', 'hybrid_battery_remaining', 'injection_timing', 'driver_demand_torque', 'actual_torque', 'reference_torque',
  ];
  assert.deepEqual(data.supported_sensor_names, mockPidNames().filter(name => !absent.includes(name)));
  assert.deepEqual(data.not_advertised_sensor_names, absent);
  assert.deepEqual(data.unknown_sensor_names, []);
  assert.equal(data.oxygen_layout_dependent_sensor_names, undefined);
  // The odometer (A6) lies beyond 0140, so the car advertises 0160, 0180 and 01A0 and nothing later.
  assert.deepEqual(commands.filter(command => !command.startsWith('AT')), ['0100', '0120', '0140', '0160', '0180', '01A0']);
  assert.deepEqual(data.blocks[2].supported_pids, ['41', '42', '43', '44', '45', '46', '49', '4A', '4C', '4D', '4E', '51', '5C', '5E', '60']);
  assert.deepEqual(data.blocks[3].supported_pids, ['80']);
  assert.deepEqual(data.blocks[5].supported_pids, ['A6']);
  assert(data.supported_sensor_names.includes('odometer'));
  const live = await client.callTool({ name: 'read_live_data', arguments: { pids: data.supported_sensor_names } });
  const values = JSON.parse(live.content[0].text).live_data;
  assert(data.supported_sensor_names.every(name => Number.isFinite(values[name].value)));
});

test('bitmap byte boundaries and continuation flags retain their exact PID numbers', async t => {
  const { commands, read } = await session(t, {
    '0100': '41 00 80 01 80 01', // 01, 10, 11, 20
    '0120': '41 20 80 00 00 00', // 21; no continuation to 40
  });
  const { data } = await read();
  assert.deepEqual(data.blocks[0].supported_pids, ['01', '10', '11', '20']);
  assert.deepEqual(data.blocks[1].supported_pids, ['21']);
  assert.deepEqual(data.supported_sensor_names, ['maf', 'throttle', 'distance_with_mil']);
  assert(data.not_advertised_sensor_names.includes('rpm'));
  assert(data.not_advertised_sensor_names.includes('oil_temp'));
  assert(!commands.includes('0140'));
  assert.equal(data.complete, true);
});

test('a valid all-zero bitmap differs from unavailable support data', async t => {
  const { commands, read } = await session(t, { '0100': '41 00 00 00 00 00' });
  const { data, response } = await read();
  assert.equal(data.complete, true);
  assert(!response.isError);
  assert.deepEqual(data.supported_sensor_names, []);
  assert.equal(data.not_advertised_sensor_names.length, mockPidNames().length);
  assert.deepEqual(data.unknown_sensor_names, []);
  assert.deepEqual(commands.filter(command => !command.startsWith('AT')), ['0100']);
});

test('no initial data leaves every sensor unknown, not unsupported', async t => {
  const { commands, read } = await session(t, { '0100': 'NO DATA' });
  const { response, data } = await read();
  assert.equal(response.isError, true);
  assert.equal(data.complete, false);
  assert.deepEqual(data.supported_sensor_names, []);
  assert.equal(data.unknown_sensor_names.length, mockPidNames().length);
  assert.deepEqual(data.not_advertised_sensor_names, []);
  assert.equal(data.blocks[0].supported_pids, null);
  assert.match(data.blocks[0].error, /support is unknown/);
  assert(!commands.includes('0120'));
});

test('when nothing could be read, the cause and a next step are at the top of the result', async t => {
  for (const [reply, error] of [['UNABLE TO CONNECT', /UNABLE TO CONNECT/], ['NO DATA', /support is unknown/]]) {
    const { read } = await session(t, { '0100': reply });
    const { response, data } = await read();
    assert.equal(response.isError, true);
    assert.match(data.error, error);
    assert.equal(data.error, data.blocks[0].error);
    assert.match(data.hint, /ignition/i);
  }
  // A later range failed: the earlier results count, so there is no error for the whole read.
  const { read } = await session(t, { '0120': 'UNABLE TO CONNECT' });
  const { response, data } = await read();
  assert.equal(response.isError, true);
  assert.equal('error' in data, false);
  assert.equal('hint' in data, false);
  assert.match(data.blocks[1].error, /UNABLE TO CONNECT/);
});

test('the next step at the top of the result fits the kind of adapter', async t => {
  const silent = { '0100': new Error('Timeout waiting for adapter response to "0100" (8000 ms)') };
  for (const [name, hint] of [['ble:d2e2f3010203', /^The Bluetooth LE adapter stopped answering/], ['serial:COM3@38400', /^The adapter stopped answering/]]) {
    const { read } = await session(t, silent, name);
    assert.match((await read()).data.hint, hint);
  }
});

for (const [label, reply, error] of [
  ['no data', 'NO DATA', /support is unknown/],
  ['truncated bitmap', '41 20 00 02 00', /expected 4 bytes/],
  ['extra bytes', '41 20 00 02 00 01 00', /expected 4 bytes/],
  ['multiple ECU replies', '41 20 00 02 00 01\r41 20 00 00 00 00', /Ambiguous/],
  ['adapter error', 'CAN ERROR', /CAN ERROR/],
]) {
  test(`partial discovery preserves earlier support after ${label}`, async t => {
    const { commands, read } = await session(t, { '0100': '41 00 08 10 00 01', '0120': reply });
    const { response, data } = await read();
    assert.equal(response.isError, true);
    assert.equal(data.complete, false);
    assert.deepEqual(data.supported_sensor_names, ['coolant_temp', 'rpm']);
    assert(data.not_advertised_sensor_names.includes('engine_load'));
    for (const name of ['fuel_level', 'module_voltage', 'oil_temp']) {
      assert(data.unknown_sensor_names.includes(name), name);
    }
    assert.match(data.blocks[1].error, error);
    assert.equal(data.blocks[1].supported_pids, null);
    assert(!commands.includes('0140'));
  });
}

test('discovery is bounded even when every bitmap bit is set', async t => {
  const responses = {};
  for (const base of ['00', '20', '40', '60', '80', 'A0', 'C0']) responses[`01${base}`] = `41 ${base} FF FF FF FF`;
  const { commands, read } = await session(t, responses);
  const { data } = await read();
  assert.equal(data.complete, true);
  assert.equal(data.blocks.length, 6);
  assert.equal(data.blocks[5].supported_pids.at(-1), 'C0');
  assert.equal(data.pid_range, '01-C0');
  assert(!commands.includes('01C0'));
});

test('a car without the later ranges stops at 0140 and lists the odometer as not advertised', async t => {
  const { commands, read } = await session(t, {
    '0100': '41 00 BE 3F A8 13', '0120': '41 20 80 01 A0 01', '0140': '41 40 7E D0 00 00', // 0140 without continuation
  });
  const { data } = await read();
  assert.equal(data.complete, true);
  assert(!commands.includes('0160'));
  assert(data.not_advertised_sensor_names.includes('odometer'));
});

test('the odometer is read as four bytes in tenths of a kilometre', async t => {
  const { client } = await session(t, { '01A6': '41 A6 00 0C D9 7C' });
  const result = await client.callTool({ name: 'read_live_data', arguments: { pids: ['走行距離'] } });
  const data = JSON.parse(result.content[0].text);
  assert.deepEqual(data.names_used, { 走行距離: 'odometer' });
  assert.equal(data.live_data.odometer.value, 84210.8);
  assert.equal(data.live_data.odometer.unit, 'km');
});

test('a wide-range oxygen sensor is read as lambda from the first two of four bytes', async t => {
  const { client } = await session(t, { '0124': '41 24 87 AE 30 00', '0134': '41 34 7A E1 80 00' });
  const result = await client.callTool({ name: 'read_live_data', arguments: { pids: ['wideband', 'o2_b1s1_lambda_pid34'] } });
  const data = JSON.parse(result.content[0].text);
  assert.deepEqual(data.names_used, { wideband: 'o2_b1s1_lambda' });
  assert(Math.abs(data.live_data.o2_b1s1_lambda.value - 1.06) < 0.001);
  assert.equal(data.live_data.o2_b1s1_lambda.unit, 'lambda');
  assert(Math.abs(data.live_data.o2_b1s1_lambda_pid34.value - 0.96) < 0.001);
});

test('the default simulated car has a switching oxygen sensor, so the wide-range lambda is unavailable, not zero', async t => {
  const { client } = await session(t);
  const result = await client.callTool({ name: 'read_live_data', arguments: { pids: ['o2_b1s1_lambda'] } });
  const data = JSON.parse(result.content[0].text);
  assert(!Number.isFinite(data.live_data.o2_b1s1_lambda?.value));
});

test('later calls rediscover support instead of retaining a stale bitmap', async t => {
  const responses = { '0100': '41 00 00 10 00 00' };
  const { commands, read } = await session(t, responses);
  assert.deepEqual((await read()).data.supported_sensor_names, ['rpm']);
  responses['0100'] = '41 00 08 00 00 00';
  assert.deepEqual((await read()).data.supported_sensor_names, ['coolant_temp']);
  assert.equal(commands.filter(command => command === '0100').length, 2);
});

// Bank 2 sensor 1 is PID 18 on a vehicle that lists its oxygen sensors with PID 13, and PID 16 on one that
// uses PID 1D. On the other numbering the same PID is another sensor, so the layout is confirmed first.
test('bank 2 upstream oxygen sensors are read only under the numbering the vehicle reports', async t => {
  const answers = { '0116': '41 16 5A FF', '0118': '41 18 96 FF', '0126': '41 26 80 00 30 00', '0128': '41 28 87 AE 30 00' };
  const names = ['o2_b2s1_voltage', 'o2_b2s1_voltage_pid16', 'o2_b2s1_lambda', 'o2_b2s1_lambda_pid26'];
  const read = async (t2, layout) => {
    const { client, commands } = await session(t2, { ...answers, ...layout });
    const result = await client.callTool({ name: 'read_live_data', arguments: { pids: names } });
    return { live: JSON.parse(result.content[0].text).live_data, commands: commands.filter(c => !/^AT/i.test(c)) };
  };

  await t.test('PID 13 numbering: PID 18 and 28 are read, PID 16 and 26 are not sent', async t2 => {
    const { live, commands } = await read(t2, { '0113': '41 13 33', '011D': 'NO DATA' });
    assert.deepEqual(live.o2_b2s1_voltage, { value: 0.75, unit: 'V' });
    assert(Math.abs(live.o2_b2s1_lambda.value - 1.06) < 0.001);
    assert.match(live.o2_b2s1_voltage_pid16.error, /PID 13, where PID 16 is a different sensor\. Use o2_b2s1_voltage /);
    assert.match(live.o2_b2s1_lambda_pid26.error, /Use o2_b2s1_lambda /);
    // The layout is asked once, and the PIDs that would be another sensor never reach the vehicle.
    assert.deepEqual(commands, ['0113', '0118', '0128']);
  });

  await t.test('PID 1D numbering: PID 16 and 26 are read, PID 18 and 28 are not sent', async t2 => {
    const { live, commands } = await read(t2, { '0113': 'NO DATA', '011D': '41 1D 0F' });
    assert.deepEqual(live.o2_b2s1_voltage_pid16, { value: 0.45, unit: 'V' });
    assert.equal(live.o2_b2s1_lambda_pid26.value, 1);
    assert.match(live.o2_b2s1_voltage.error, /PID 1D, where PID 18 is a different sensor\. Use o2_b2s1_voltage_pid16 /);
    assert.match(live.o2_b2s1_lambda.error, /Use o2_b2s1_lambda_pid26 /);
    assert.deepEqual(commands, ['0113', '011D', '0116', '0126']);
  });

  await t.test('numbering unknown: nothing is read and nothing is guessed', async t2 => {
    const { live, commands } = await read(t2, { '0113': 'NO DATA', '011D': 'NO DATA' });
    for (const name of names) assert.match(live[name].error, /did not answer PID 13 or 1D/);
    assert.deepEqual(commands, ['0113', '011D']);
  });

  await t.test('the simulated car has one bank, so bank 2 is unavailable and other sensors are unaffected', async t2 => {
    const { client, commands } = await session(t2);
    const result = await client.callTool({ name: 'read_live_data', arguments: { pids: ['rpm', 'o2_b2s1_voltage'] } });
    const live = JSON.parse(result.content[0].text).live_data;
    assert(Number.isFinite(live.rpm.value));
    assert.match(live.o2_b2s1_voltage.error, /^No data/);
    assert.deepEqual(commands.filter(c => !/^AT/i.test(c)), ['010C', '0113', '0118']);
  });

  await t.test('a read without these sensors does not ask for the numbering', async t2 => {
    const { client, commands } = await session(t2);
    await client.callTool({ name: 'read_live_data', arguments: {} });
    assert(!commands.includes('0113') && !commands.includes('011D'));
  });
});

// Bank 2 sensor 2 (downstream) is PID 19 under PID 13 numbering and PID 17 under PID 1D numbering.
// Under the other numbering PID 19 is bank 3 sensor 2 and PID 17 is bank 1 sensor 4.
test('bank 2 downstream oxygen sensors are read only under the numbering the vehicle reports', async t => {
  const answers = { '0117': '41 17 5A FF', '0119': '41 19 8C FF' };
  const names = ['o2_b2s2_voltage', 'o2_b2s2_voltage_pid17'];
  const read = async (t2, layout) => {
    const { client, commands } = await session(t2, { ...answers, ...layout });
    const result = await client.callTool({ name: 'read_live_data', arguments: { pids: names } });
    return { live: JSON.parse(result.content[0].text).live_data, commands: commands.filter(c => !/^AT/i.test(c)) };
  };

  await t.test('PID 13 numbering: PID 19 is read, PID 17 is not sent', async t2 => {
    const { live, commands } = await read(t2, { '0113': '41 13 33', '011D': 'NO DATA' });
    assert.deepEqual(live.o2_b2s2_voltage, { value: 0.7, unit: 'V' });
    assert.match(live.o2_b2s2_voltage_pid17.error, /PID 13, where PID 17 is a different sensor\. Use o2_b2s2_voltage /);
    assert.deepEqual(commands, ['0113', '0119']);
  });

  await t.test('PID 1D numbering: PID 17 is read, PID 19 is not sent', async t2 => {
    const { live, commands } = await read(t2, { '0113': 'NO DATA', '011D': '41 1D 0F' });
    assert.deepEqual(live.o2_b2s2_voltage_pid17, { value: 0.45, unit: 'V' });
    assert.match(live.o2_b2s2_voltage.error, /PID 1D, where PID 19 is a different sensor\. Use o2_b2s2_voltage_pid17 /);
    assert.deepEqual(commands, ['0113', '011D', '0117']);
  });

  await t.test('numbering unknown: nothing is read and nothing is guessed', async t2 => {
    const { live, commands } = await read(t2, { '0113': 'NO DATA', '011D': 'NO DATA' });
    for (const name of names) assert.match(live[name].error, /did not answer PID 13 or 1D/);
    assert.deepEqual(commands, ['0113', '011D']);
  });
});

// Cars whose wide-range sensors report current instead of voltage use PID 34-3B. Bank 2 sensor 1 is
// PID 38 under PID 13 numbering and PID 36 under PID 1D numbering (where PID 38 is bank 3 sensor 1).
test('bank 2 upstream lambda from the current-type PIDs is read only under the numbering the vehicle reports', async t => {
  const answers = { '0126': '41 26 80 00 30 00', '0128': '41 28 80 00 30 00', '0136': '41 36 7A E1 80 00', '0138': '41 38 87 AE 80 00' };
  const names = ['o2_b2s1_lambda_pid38', 'o2_b2s1_lambda_pid36'];
  const read = async (t2, layout) => {
    const { client, commands } = await session(t2, { ...answers, ...layout });
    const result = await client.callTool({ name: 'read_live_data', arguments: { pids: names } });
    return { live: JSON.parse(result.content[0].text).live_data, commands: commands.filter(c => !/^AT/i.test(c)) };
  };

  await t.test('PID 13 numbering: PID 38 is read, PID 36 is not sent', async t2 => {
    const { live, commands } = await read(t2, { '0113': '41 13 33', '011D': 'NO DATA' });
    assert.equal(live.o2_b2s1_lambda_pid38.unit, 'lambda');
    assert(Math.abs(live.o2_b2s1_lambda_pid38.value - 1.06) < 0.001);
    // The suggestion is the current-type name for this location, not the voltage-type PID 28 name.
    assert.match(live.o2_b2s1_lambda_pid36.error, /PID 13, where PID 36 is a different sensor\. Use o2_b2s1_lambda_pid38 /);
    assert.deepEqual(commands, ['0113', '0138']);
  });

  await t.test('PID 1D numbering: PID 36 is read, PID 38 is not sent', async t2 => {
    const { live, commands } = await read(t2, { '0113': 'NO DATA', '011D': '41 1D 0F' });
    assert(Math.abs(live.o2_b2s1_lambda_pid36.value - 0.96) < 0.001);
    assert.match(live.o2_b2s1_lambda_pid38.error, /PID 1D, where PID 38 is a different sensor\. Use o2_b2s1_lambda_pid36 /);
    assert.deepEqual(commands, ['0113', '011D', '0136']);
  });

  await t.test('numbering unknown: nothing is read and nothing is guessed', async t2 => {
    const { live, commands } = await read(t2, { '0113': 'NO DATA', '011D': 'NO DATA' });
    for (const name of names) assert.match(live[name].error, /did not answer PID 13 or 1D/);
    assert.deepEqual(commands, ['0113', '011D']);
  });

  await t.test('the simulated cars do not answer these PIDs', async t2 => {
    const { client } = await session(t2);
    const result = await client.callTool({ name: 'read_live_data', arguments: { pids: ['o2_b2s1_lambda_pid38'] } });
    assert.match(JSON.parse(result.content[0].text).live_data.o2_b2s1_lambda_pid38.error, /^No data/);
  });
});

test('advertised PIDs that depend on the oxygen sensor numbering are listed apart from supported sensors', async t => {
  // 0100 advertises PID 13, 14, 15, 18 and the next range; 0120 advertises PID 28 only.
  const { read } = await session(t, { '0100': '41 00 00 00 39 01', '0120': '41 20 01 00 00 00' });
  const { data } = await read();
  assert.deepEqual(data.oxygen_layout_dependent_sensor_names, ['o2_b2s1_voltage', 'o2_b2s1_lambda']);
  assert.match(data.oxygen_layout_note, /read_readiness/);
  assert.deepEqual(data.supported_sensor_names, ['o2_b1s1_voltage', 'o2_b1s2_voltage']);
  assert(data.not_advertised_sensor_names.includes('o2_b2s1_voltage_pid16'));
});
