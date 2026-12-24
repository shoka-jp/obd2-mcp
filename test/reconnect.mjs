import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { TcpTransport } from '../dist/transport.js';
import { buildServer } from '../dist/server.js';

/**
 * A WiFi-style adapter on localhost that answers like the mock. `drop()` cuts the current link and waits until the program
 * has seen that. `links` are the program's ends of the links, in order.
 */
async function wifiAdapter(t) {
  const mock = new MockTransport('catalyst');
  const sockets = new Set();
  const links = [];
  const { createConnection } = net;
  t.mock.method(net, 'createConnection', (...args) => { const link = createConnection(...args); links.push(link); return link; });
  let connections = 0;
  const server = net.createServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let buffer = '';
    socket.on('data', async chunk => {
      buffer += chunk.toString('latin1');
      let idx;
      while ((idx = buffer.indexOf('\r')) !== -1) {
        const command = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (command) socket.write((await mock.sendRaw(command)) + '>');
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { for (const s of sockets) s.destroy(); server.close(resolve); }));
  return {
    port: server.address().port,
    connections: () => connections,
    links,
    drop: async () => {
      const seen = new Promise(resolve => links.at(-1).once('close', resolve));
      for (const s of sockets) s.destroy();
      await seen;
    },
  };
}

async function session(t, elm, deps) {
  const server = buildServer(elm, false, deps);
  const client = new Client({ name: 'reconnect-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { result, data: JSON.parse(result.content[0].text) };
  };
}

test('after the link drops, reconnect restores reads without a restart', async t => {
  const adapter = await wifiAdapter(t);
  const call = await session(t, new Elm327(new TcpTransport('127.0.0.1', adapter.port)));
  assert.deepEqual((await call('read_dtcs')).data.stored_dtcs, ['P0420']);
  await adapter.drop();
  const broken = await call('read_dtcs');
  assert.equal(broken.result.isError, true);
  assert.match(broken.data.error, /unusable|closed/);
  assert.match(broken.data.hint, /ask Claude to reconnect/);
  const { result, data } = await call('reconnect');
  assert.notEqual(result.isError, true);
  assert.equal(data.reconnected, true);
  assert.match(data.adapter, /ELM327/);
  assert.equal(data.vehicle_communication, 'not_checked');
  assert.equal(adapter.connections(), 2);
  // A late close event from the dropped link must not break the new one.
  adapter.links[0].emit('close');
  assert.deepEqual((await call('read_dtcs')).data.stored_dtcs, ['P0420']);
  assert.deepEqual((await call('read_dtcs')).data.stored_dtcs, ['P0420']);
});

test('reconnecting a working link opens a fresh one and sends only adapter commands', async t => {
  const mock = new MockTransport('catalyst');
  const log = [];
  const transport = {
    describe: () => 'serial:/dev/ttyUSB0@38400',
    open: async () => { log.push('<open>'); },
    close: async () => { log.push('<close>'); },
    sendRaw: async c => { log.push(c); return mock.sendRaw(c); },
  };
  const call = await session(t, new Elm327(transport));
  await call('read_dtcs');
  log.length = 0;
  const { data } = await call('reconnect');
  assert.equal(data.reconnected, true);
  assert.deepEqual(log, ['<close>', '<open>', 'ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0']);
});

test('a failed reconnect reports the error with a next step', async t => {
  const transport = {
    describe: () => 'tcp:192.168.0.10:35000',
    open: async () => { throw new Error('connect ECONNREFUSED 192.168.0.10:35000'); },
    close: async () => {},
    sendRaw: async () => 'OK',
  };
  const call = await session(t, new Elm327(transport));
  const { result, data } = await call('reconnect');
  assert.equal(result.isError, true);
  assert.match(data.error, /ECONNREFUSED/);
  assert.match(data.hint, /adapter's own WiFi network/);
});

/** An adapter that is out of reach at first: an attempt to connect then takes 10 seconds of a fake clock, and giving it up 2 more. */
function distantAdapter(t) {
  const mock = new MockTransport('catalyst');
  const adapter = { clock: 0, opens: 0, inReach: false };
  let givingUp = 0;
  t.mock.method(performance, 'now', () => adapter.clock);
  adapter.transport = {
    describe: () => 'tcp:192.168.0.10:35000',
    open: async () => {
      adapter.opens++;
      if (adapter.inReach) return;
      adapter.clock += 10000;
      givingUp = 2000;
      throw new Error('Timed out after 10000 ms connecting to the adapter at tcp:192.168.0.10:35000.');
    },
    close: async () => {
      adapter.clock += givingUp;
      givingUp = 0;
    },
    sendRaw: c => mock.sendRaw(c),
  };
  return adapter;
}

test('an adapter that cannot be reached is tried once for a whole report, and again a second later', async t => {
  const adapter = distantAdapter(t);
  const call = await session(t, new Elm327(adapter.transport));
  const live = (await call('read_live_data')).data.live_data;
  assert.ok(Object.keys(live).length > 5);
  for (const [sensor, value] of Object.entries(live)) assert.match(value.error, /^Timed out after 10000 ms connecting/, sensor);
  assert.equal(adapter.opens, 1);
  adapter.clock += 1000;
  const { read_live_data, ...sections } = (await call('read_diagnostic_report')).data.sections;
  for (const [name, { is_error, data }] of Object.entries(sections)) {
    assert.equal(is_error, true, name);
    assert.match(data.error, /^Timed out after 10000 ms connecting/, name);
    assert.match(data.hint, /adapter's own WiFi network/, name);
  }
  assert.equal(adapter.opens, 2);
  adapter.inReach = true;
  adapter.clock += 999;
  assert.equal((await call('read_dtcs')).result.isError, true);
  adapter.clock += 1;
  assert.deepEqual((await call('read_dtcs')).data.stored_dtcs, ['P0420']);
  assert.equal(adapter.opens, 3);
});

test('after a failed start, reconnect and use_adapter still try at once', async t => {
  const adapter = distantAdapter(t);
  const elm = new Elm327(adapter.transport);
  const call = await session(t, elm, { connect: () => ({ transport: adapter.transport, mock: false }) });
  await call('read_dtcs');
  await call('reconnect');
  assert.equal(adapter.opens, 2);
  assert.match((await call('read_dtcs')).data.error, /^Timed out/);
  assert.equal(adapter.opens, 2, 'a failed reconnect counts as well');
  adapter.inReach = true;
  assert.equal((await call('reconnect')).data.reconnected, true);
  await elm.close();
  assert.deepEqual((await call('read_dtcs')).data.stored_dtcs, ['P0420'], 'the start that worked ends the wait');
  adapter.inReach = false;
  await call('reconnect');
  adapter.inReach = true;
  assert.equal((await call('use_adapter', { connection: 'tcp:192.168.0.10:35000' })).data.connected, true);
});

test('a start that fails quickly costs only its own value: the next one may work', async t => {
  const mock = new MockTransport('catalyst');
  let clock = 0;
  let opens = 0;
  t.mock.method(performance, 'now', () => clock);
  const call = await session(t, new Elm327({
    describe: () => 'serial:COM7@38400', close: async () => {}, sendRaw: c => mock.sendRaw(c),
    open: async () => {
      clock += 300;
      if (++opens === 1) throw new Error('Could not open serial:COM7: Unknown error code 121.');
    },
  }));
  const { read_dtcs, ...others } = (await call('read_diagnostic_report')).data.sections;
  assert.equal(read_dtcs.is_error, true);
  for (const [name, section] of Object.entries(others)) assert.equal(section.is_error, false, name);
  assert.equal(opens, 2);
});

test('switching to the same adapter again closes the current connection first', async t => {
  const events = [];
  const make = name => {
    const mock = new MockTransport('catalyst');
    return {
      describe: () => 'serial:COM3@38400',
      open: async () => { events.push(`${name}:open`); },
      close: async () => { events.push(`${name}:close`); },
      sendRaw: c => mock.sendRaw(c),
    };
  };
  const first = make('first');
  const call = await session(t, new Elm327(first), { connect: () => ({ transport: make('second'), mock: false }) });
  await call('read_dtcs');
  const { data } = await call('use_adapter', { connection: 'serial:COM3' });
  assert.equal(data.connected, true);
  assert.ok(events.indexOf('first:close') < events.indexOf('second:open'), events.join(' '));
});
