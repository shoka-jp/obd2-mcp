import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';

// A fake clock: sleep advances time instantly, so the tests do not wait. The first request to the
// vehicle can take `search` ms, as when the adapter has to find it, and every later one `read` ms.
async function session(t, { scenario = 'catalyst', failAfter, search = 0, read = 0, answers = {} } = {}) {
  const mock = new MockTransport(scenario);
  const commands = [];
  let clock = 1_000_000;
  let found = false;
  const sleeps = [];
  const transport = {
    describe: () => mock.describe(), open: () => mock.open(), close: () => mock.close(),
    sendRaw: async command => {
      commands.push(command);
      if (failAfter !== undefined && commands.length > failAfter) throw new Error('Connection closed.');
      if (!command.startsWith('AT')) {
        clock += found ? read : search;
        found ||= answers[command] !== 'NO DATA\r';
      }
      return answers[command] ?? mock.sendRaw(command);
    },
  };
  const server = buildServer(new Elm327(transport), true, {
    sleep: async ms => { sleeps.push(ms); clock += ms; },
    now: () => clock,
  });
  const client = new Client({ name: 'watch-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (args, options) => {
    const from = clock;
    const response = await client.callTool({ name: 'watch_live_data', arguments: args }, undefined, options);
    return { response, data: JSON.parse(response.content[0].text), took: clock - from };
  };
  return { call, commands, sleeps };
}

test('watch_live_data samples each sensor at the interval and summarises it', async t => {
  const { call, commands, sleeps } = await session(t);
  const { response, data } = await call({ pids: ['rpm', 'coolant_temp'], seconds: 6, interval_seconds: 2 });
  assert(!response.isError);
  assert.deepEqual(data.samples.map(s => s.t), [0, 2, 4, 6]);
  assert.deepEqual(sleeps, [2000, 2000, 2000]);
  assert.deepEqual(commands.filter(c => c === '010C').length, 4);
  assert.deepEqual(commands.filter(c => c === '0105').length, 4);
  assert.deepEqual([...new Set(commands.filter(c => !/^AT/i.test(c)))], ['0100', '010C', '0105'], 'only the requested Mode 01 reads reach the vehicle, after the 0100 with which the adapter finds it');
  const { rpm, coolant_temp } = data.summary;
  assert.equal(rpm.unit, 'rpm');
  assert.equal(rpm.readings, 4);
  assert.equal(rpm.failed, 0);
  assert(rpm.min <= rpm.first && rpm.first <= rpm.max);
  assert.equal(coolant_temp.first, coolant_temp.last);
  assert.equal(data.simulated, true);
  assert.match(data.note, /parked/);
});

test('defaults watch for 20 seconds every 2 seconds', async t => {
  const { call } = await session(t);
  const { data } = await call({ pids: ['rpm'] });
  assert.equal(data.interval_seconds, 2);
  assert.equal(data.samples.length, 11);
  assert.equal(data.samples.at(-1).t, 20);
});

test('unknown sensor names are rejected before anything is sent', async t => {
  const { call, commands } = await session(t);
  const before = commands.length;
  const { response, data } = await call({ pids: ['rpm', 'boost'] });
  assert.equal(response.isError, true);
  assert.match(data.error, /Unknown sensor name "boost"\./);
  assert.equal(commands.length, before);
});

test('limits on sensors, duration and interval are enforced', async t => {
  const { call } = await session(t);
  for (const args of [
    { pids: [] },
    { pids: ['rpm', 'coolant_temp', 'maf', 'throttle', 'engine_load'] },
    { pids: ['rpm'], seconds: 31 },
    { pids: ['rpm'], seconds: 4 },
    { pids: ['rpm'], interval_seconds: 6 },
    { pids: ['rpm'], interval_seconds: 0 },
  ]) {
    const response = await call(args).then(r => r.response, err => ({ isError: true, err }));
    assert.equal(response.isError, true, JSON.stringify(args));
  }
});

test('an unsupported sensor stays null and is counted as failed', async t => {
  const { call } = await session(t, { scenario: 'partial' });
  const { response, data } = await call({ pids: ['maf', 'coolant_temp'], seconds: 5, interval_seconds: 5 });
  assert(!response.isError);
  assert.deepEqual(data.samples.map(s => s.values.maf), [null, null]);
  assert.deepEqual(data.summary.maf, { unit: 'g/s', min: null, max: null, first: null, last: null, readings: 0, failed: 2 });
  assert.equal(data.summary.coolant_temp.first, 72);
  assert.equal('stopped_early' in data, false);
});

test('a lost connection stops watching and returns what was read', async t => {
  const { call, commands } = await session(t, { failAfter: 0 });
  // The first command (the adapter setup) already fails, as when the adapter is unplugged.
  const { response, data } = await call({ pids: ['rpm'], seconds: 10, interval_seconds: 1 });
  assert(!response.isError);
  assert.match(data.stopped_early, /Connection closed/);
  assert.equal(data.samples.length, 1);
  assert.equal(commands.length, 2, 'once to find the car, and once for the first sample');
});

test('reports MCP progress for each sample when the client asks for it', async t => {
  const { call } = await session(t);
  const progress = [];
  const { data } = await call({ pids: ['rpm'], seconds: 6, interval_seconds: 2 }, { onprogress: p => progress.push(p) });
  assert.equal(data.samples.length, 4);
  assert.deepEqual(progress.map(p => [p.progress, p.total]), [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.match(progress[0].message, /Sample 1 of 4/);
});

test('other sensor names are accepted and mapped', async t => {
  const { call } = await session(t);
  const { response, data } = await call({ pids: ['speed', 'coolant'], seconds: 5, interval_seconds: 5 });
  assert.notEqual(response.isError, true);
  assert.deepEqual(Object.keys(data.summary).sort(), ['coolant_temp', 'vehicle_speed']);
});

test('a sensor that depends on the oxygen sensor numbering is refused before sampling when the numbering differs', async t => {
  // The simulated car answers PID 13, where PID 16 is bank 1 sensor 3, not bank 2 sensor 1.
  const { call, commands, sleeps } = await session(t);
  const { response, data } = await call({ pids: ['rpm', 'o2_b2s1_voltage_pid16'], seconds: 6, interval_seconds: 2 });
  assert.equal(response.isError, true);
  assert.match(JSON.stringify(data), /PID 13, where PID 16 is a different sensor/);
  assert.deepEqual(commands.filter(c => !/^AT/i.test(c)), ['0100', '0113']);
  assert.equal(sleeps.length, 0);
});

test('the matching bank 2 name is watched; on the one-bank simulated car it stays null', async t => {
  const { call, commands } = await session(t);
  const { response, data } = await call({ pids: ['o2_b2s1_voltage'], seconds: 5, interval_seconds: 5 });
  assert.notEqual(response.isError, true);
  assert.equal(data.summary.o2_b2s1_voltage.readings, 0);
  assert.equal(data.summary.o2_b2s1_voltage.failed, 2);
  assert.deepEqual(commands.filter(c => !/^AT/i.test(c)), ['0100', '0113', '0118', '0118']);
});

test('the search for the vehicle is not counted as watching time, before the first reading or in it', async t => {
  for (const [scenario, pid, search, answers, seconds] of [
    ['catalyst', 'rpm', 25000, {}, 45.25],
    ['partial', 'maf', 25000, {}, 45.25], // the partial car does not answer maf
    ['catalyst', 'rpm', 12000, { '0100': 'NO DATA\r' }, 44.25], // the adapter searches again with the first reading
  ]) {
    const { call } = await session(t, { scenario, search, read: 250, answers });
    const { data, took } = await call({ pids: [pid] });
    assert.deepEqual(data.samples.map(s => s.t), [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20], pid);
    assert.equal('stopped_early' in data, false);
    assert.equal(took, seconds * 1000, `${scenario} ${search}`);
  }
});

test('one call ends before an MCP client gives up after 60 seconds, and says so', async t => {
  const four = ['rpm', 'coolant_temp', 'vehicle_speed', 'engine_load'];
  for (const [label, options, pids] of [
    ['search in the first reading', { search: 25000, read: 300 }, four],
    ['search while asking for the oxygen sensor numbering', { scenario: 'misfire', search: 29000, read: 300 }, ['o2_b2s1_voltage']],
    ['slow answers only', { search: 700, read: 700 }, four],
  ]) {
    const { call } = await session(t, options);
    const { data, took } = await call({ pids, seconds: 30, interval_seconds: 1 });
    assert.match(data.stopped_early, /55 seconds/, label);
    assert.ok(took > 50000 && took < 58000, `${label}: ${took} ms`);
    assert.ok(data.samples.length > 15 && data.samples.length < 31, `${label}: ${data.samples.length} samples`);
    assert.equal(data.summary[pids[0]].readings, data.samples.length, label);
  }
});

test('sensors that only answer slowly do not restart the clock', async t => {
  const { call } = await session(t, { search: 400, read: 400 });
  const { data } = await call({ pids: ['rpm', 'coolant_temp', 'vehicle_speed', 'engine_load'], seconds: 5, interval_seconds: 1 });
  assert.deepEqual(data.samples.map(s => s.t), [0, 1.6, 3.2, 4.8, 6.4, 8]);
});

test('a sensor that two control modules answer costs only its own values, and the result says why', async t => {
  const mock = new MockTransport();
  const transport = {
    describe: () => 'serial:COM5@38400', open: async () => {}, close: async () => {},
    sendRaw: async command => (command === '0105' ? '41 05 7B\r41 05 7C' : mock.sendRaw(command)),
  };
  const server = buildServer(new Elm327(transport), false, { sleep: async () => {} });
  const client = new Client({ name: 'watch-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  const data = JSON.parse((await client.callTool({ name: 'watch_live_data', arguments: { pids: ['coolant_temp', 'rpm'], seconds: 5, interval_seconds: 1 } })).content[0].text);
  assert.equal('stopped_early' in data, false);
  assert.deepEqual([data.summary.rpm.readings, data.summary.coolant_temp.readings, data.summary.coolant_temp.failed], [6, 0, 6]);
  assert.match(data.summary.coolant_temp.error, /^Ambiguous or invalid response to "0105"/);
  assert.match(data.hint, /More than one control module/);
});

test('the scale that a car states for itself is asked for once; when it cannot be read, only that sensor has no values', async t => {
  const answers = { '0140': '41 40 7E D1 0C 01', '0110': '41 10 10 00', '0150': '41 50 64 00 00 00' }; // air flow up to 1000 g/s
  const { call, commands } = await session(t, { answers });
  const { data } = await call({ pids: ['maf', 'rpm'], seconds: 6, interval_seconds: 2 });
  assert.deepEqual([data.summary.maf.min, data.summary.maf.max, data.summary.maf.readings], [62.5, 62.5, 4]);
  assert.deepEqual(['0140', '0150'].map(command => commands.filter(c => c === command).length), [1, 1]);
  answers['0150'] = 'NO DATA\r';
  const other = await session(t, { answers });
  const { data: partly } = await other.call({ pids: ['maf', 'rpm'], seconds: 6, interval_seconds: 2 });
  assert.deepEqual([partly.summary.maf.readings, partly.summary.maf.failed, partly.summary.rpm.readings, partly.stopped_early], [0, 4, 4, undefined]);
  assert.match(partly.summary.maf.error, /^Read, but not shown.*PID 50/);
});
