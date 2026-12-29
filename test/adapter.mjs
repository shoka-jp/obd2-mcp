import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';
import { adapterCandidates, findAdapters, NOT_CHECKED } from '../dist/discover.js';

/**
 * A local TCP "WiFi adapter" that answers like an ELM327, using the mock vehicle's responses. The car answers after
 * `delay` ms, and after `silentAfter` answers no more.
 */
async function fakeWifiAdapter(t, { scenario = 'catalyst', delay = 0, silentAfter = Infinity } = {}) {
  const mock = new MockTransport(scenario);
  const commands = [];
  const adapter = { commands, connections: 0, asked: 0 };
  const sockets = new Set();
  const server = net.createServer(socket => {
    adapter.connections++;
    sockets.add(socket);
    socket.on('error', () => {});
    let buffer = '';
    socket.on('data', async chunk => {
      buffer += chunk.toString('latin1');
      let idx;
      while ((idx = buffer.indexOf('\r')) !== -1) {
        const command = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!command) continue;
        commands.push(command);
        if (!command.startsWith('AT') && adapter.asked++ >= silentAfter) continue;
        if (delay && !command.startsWith('AT')) await new Promise(resolve => setTimeout(resolve, delay));
        socket.write((await mock.sendRaw(command)) + '>');
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { for (const socket of sockets) socket.destroy(); server.close(resolve); }));
  return Object.assign(adapter, { connection: `tcp:127.0.0.1:${server.address().port}` });
}

async function session(t, deps, approve) {
  const server = buildServer(new Elm327(new MockTransport()), true, deps);
  const client = new Client({ name: 'adapter-test', version: '1' }, approve ? { capabilities: { elicitation: { form: {} } } } : {});
  if (approve) client.setRequestHandler(ElicitRequestSchema, approve);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name, args = {}, options = {}) => {
    const response = await client.callTool({ name, arguments: args }, undefined, options);
    return { response, data: JSON.parse(response.content[0].text) };
  };
  return { client, server, call };
}

test('use_adapter switches from mock to a real adapter; data is no longer labeled simulated and clearing stays blocked', async t => {
  delete process.env.OBD2MCP_ENABLE_CLEAR;
  const adapter = await fakeWifiAdapter(t);
  const { call } = await session(t);
  assert.equal((await call('read_dtcs')).data.simulated, true);

  const switched = await call('use_adapter', { connection: adapter.connection });
  assert(!switched.response.isError, JSON.stringify(switched.data));
  assert.equal(switched.data.connected, true);
  assert.match(switched.data.adapter, /ELM327/);
  assert.equal(switched.data.simulated, undefined);
  assert.match(switched.data.note, /until the server restarts/);
  assert.ok(adapter.commands.includes('ATZ'));
  assert.ok(!adapter.commands.some(c => /^0[1-9A]/.test(c)), 'switching contacts only the adapter, not the vehicle');

  const codes = await call('read_dtcs');
  assert.deepEqual(codes.data.stored_dtcs, ['P0420']);
  assert.equal(codes.data.simulated, undefined, 'real-adapter data is not labeled simulated');
  assert.match(codes.data.source, /^tcp:127\.0\.0\.1:/);

  const cleared = await call('clear_dtcs', { confirm: true });
  assert.equal(cleared.response.isError, true);
  assert.match(cleared.data.error, /disabled/);
  assert.ok(!adapter.commands.includes('04'), 'Mode 04 never reaches the adapter');

  const back = await call('use_adapter', { connection: 'mock' });
  assert.equal(back.data.simulated, true);
  assert.equal((await call('read_dtcs')).data.simulated, true);
});

test('use_adapter keeps the current connection when the adapter does not answer', async t => {
  const { call } = await session(t);
  const failed = await call('use_adapter', { connection: 'tcp:127.0.0.1:1' });
  assert.equal(failed.response.isError, true);
  assert.equal(failed.data.connected, false);
  assert.match(failed.data.current_connection, /^mock/);
  assert.match(failed.data.hint, /WiFi/);
  assert.equal((await call('read_dtcs')).data.simulated, true);
});

test('use_adapter rejects an invalid connection value with the usual message', async t => {
  const { call } = await session(t);
  const bad = await call('use_adapter', { connection: 'COM3' });
  assert.equal(bad.response.isError, true);
  assert.match(bad.data.error, /expected mock, serial:<path>, tcp:<host>:<port>, or ble:<id>/);
});

test('find_adapter suggests use_adapter with the found connection', async t => {
  const { call } = await session(t, {
    findAdapters: async () => ({
      found: [{ connection: 'serial:COM5', description: 'USB-SERIAL CH340 (COM5)', reason: 'USB-serial chip CH340/CH341', status: 'elm327_found', adapter: 'ELM327 v1.5', baud: 38400 }],
      checked: [], skipped: [],
    }),
  });
  const { response, data } = await call('find_adapter');
  assert(!response.isError);
  assert.match(data.next_step, /Ask the user, then call use_adapter with connection serial:COM5/);
  assert.match(data.current_connection, /^mock/);
});

test('find_adapter explains next steps when no port looks like an adapter', async t => {
  const { call } = await session(t, { findAdapters: async () => ({ found: [], checked: [], skipped: [] }) });
  const { response, data } = await call('find_adapter');
  assert(!response.isError);
  assert.match(data.next_step, /pair the Bluetooth adapter/);
  assert.match(data.next_step, /Bluetooth LE-only adapter .* include_ble true \(experimental/);
  // Whoever sits in the car with such an adapter and only the extension: the page in the browser is made for it.
  assert.match(data.next_step, /there is a page in the browser: open https:\/\/shoka-jp\.github\.io\/automotive-ai-skills\/tools\/obd2-reader\.html in Chrome or Edge on Windows or macOS, .*not on an iPhone.*Do not pair the adapter\..*Nobody has tried that with a real adapter yet/);
});

test('find_adapter says what to do about ports the search had no time for', async t => {
  let skipped = [];
  const silent = { connection: 'serial:COM5', description: null, reason: 'test', status: 'no_answer' };
  const { call } = await session(t, { findAdapters: async () => ({ found: [], checked: [silent], skipped }) });
  assert.doesNotMatch((await call('find_adapter')).data.next_step, /ran out of time/);
  skipped = [{ connection: 'serial:COM8', description: `COM8 ${NOT_CHECKED}` }];
  assert.match((await call('find_adapter')).data.next_step, /^No adapter answered\..*ran out of time: an entry marked not checked in skipped may be the adapter, so ask the user, then try it with use_adapter\. For an adapter with Bluetooth LE only, there is a page in the browser: /);
});

const port =(path, extra = {}) => ({ connection: `serial:${path}`, path, description: null, manufacturer: null, vendor_id: null, product_id: null, usb_serial_chip: null, ...extra });

test('only adapter-like ports are opened', () => {
  const { candidates, skipped } = adapterCandidates([
    port('COM5', { description: 'USB-SERIAL CH340 (COM5)', usb_serial_chip: 'CH340/CH341' }),
    port('COM7', { description: 'Standard Serial over Bluetooth link (COM7)' }),
    port('/dev/tty.OBDII-SPPDev'),
    port('/dev/tty.Bluetooth-Incoming-Port'),
    port('COM1', { description: 'Communications Port (COM1)' }),
    port('/dev/ttyS0'),
  ]);
  assert.deepEqual(candidates.map(c => c.port.path), ['COM5', 'COM7', '/dev/tty.OBDII-SPPDev']);
  assert.deepEqual(skipped.map(p => p.path), ['/dev/tty.Bluetooth-Incoming-Port', 'COM1', '/dev/ttyS0']);
});

test('findAdapters identifies an ELM327, retries USB ports at other speeds, and closes every port', async () => {
  const opened = [];
  const closed = [];
  const open = (path, baud) => ({
    describe: () => `serial:${path}@${baud}`,
    open: async () => { opened.push(`${path}@${baud}`); },
    close: async () => { closed.push(`${path}@${baud}`); },
    sendRaw: async () => {
      if (path === 'COM5' && baud === 115200) return 'ATZ\r\rELM327 v2.1\r\r';
      if (path === 'COM6') return 'OK\r';
      throw new Error('Timeout waiting for adapter response to "ATZ" (10 ms)');
    },
  });
  const result = await findAdapters({
    list: async () => [
      port('COM5', { usb_serial_chip: 'CH340/CH341' }),
      port('COM6', { usb_serial_chip: 'FTDI' }),
      port('COM7', { description: 'Standard Serial over Bluetooth link (COM7)' }),
      port('COM1', { description: 'Communications Port (COM1)' }),
    ],
    open, timeoutMs: 10,
  });
  assert.deepEqual(result.found.map(f => [f.connection, f.adapter, f.baud]), [['serial:COM5', 'ELM327 v2.1', 115200]]);
  assert.equal(result.checked.find(c => c.connection === 'serial:COM6').status, 'not_elm327');
  assert.equal(result.checked.find(c => c.connection === 'serial:COM7').status, 'no_answer');
  assert.deepEqual(opened.filter(o => o.startsWith('COM7')), ['COM7@38400'], 'Bluetooth ports are tried once');
  assert.ok(!opened.some(o => o.startsWith('COM1')), 'unrelated ports are never opened');
  assert.deepEqual([...closed].sort(), [...opened].sort(), 'every opened port is closed');
});

test('find_adapter tells an adapter under another name from other devices by the form of its answer, and sends only ATZ', async () => {
  const sent = [];
  const check = async (reply, silentAt) => {
    const open = (_, baud) => ({
      describe: () => 'test', open: async () => {}, close: async () => {},
      sendRaw: async command => { sent.push(command); if (baud === silentAt) throw new Error('Timeout waiting for adapter response to "ATZ" (10 ms)'); return reply; },
    });
    const { found, checked: [result] } = await findAdapters({ list: async () => [port('COM5', { usb_serial_chip: 'CH340/CH341' })], open, timeoutMs: 10 });
    assert.deepEqual(found, []);
    return [result.status, result.adapter, result.baud];
  };
  assert.deepEqual(await check('ATZ\r\r\rOBDII v1.5\r\r'), ['elm327_like', 'OBDII v1.5', 38400]);
  assert.deepEqual(await check('\r\rCarista \r\r', 38400), ['elm327_like', 'Carista', 115200], 'without echo, and at another speed');
  assert.deepEqual(await check('ATZ\r\r\n\r\nLM327 v1.5\r\n\r\n'), ['elm327_like', 'LM327 v1.5', 38400], 'with line feeds');
  for (const other of [
    'ATZ\r\r\rOK\r\r', 'ATZ\r\r\r?\r\r', 'ATZ\r\r', // no name
    'ATZ\r\nOK\r\n', // a modem
    'RPV00002+3780657-1220273015126;ID=1234;*7F<\r\n', // a GPS receiver whose messages begin with >
    'ATZ\r\nUnknown command\r\n\r\n', "ATZ\r\nstdin:1: unexpected symbol near '<eof>'\r\n", '\r\n\r\n1) Start\r\n2) Stop\r\n\r\n', '\r\n\r\nready\r\n', '\r\n\r\nready\r\n\r\nSwitch', // consoles
  ]) assert.deepEqual(await check(other), ['not_elm327', undefined, undefined], other);
  assert.deepEqual([...new Set(sent)], ['ATZ']);
});

test('an adapter under another name is not called found; the user is asked before use_adapter tries it', async t => {
  const like = { connection: 'serial:COM5', description: null, reason: 'test', status: 'elm327_like', adapter: 'OBDII v1.5', baud: 115200 };
  let found = [];
  const { call } = await session(t, { findAdapters: async () => ({ found, checked: [like, ...found], skipped: [] }) });
  assert.match((await call('find_adapter')).data.next_step, /^serial:COM5 answers like an ELM327 adapter, but under a name that is not known \(adapter in checked\)\. Ask the user whether it is theirs; if so, call use_adapter with connection serial:COM5 and baud 115200\. Otherwise no adapter answered\. Check that/);
  found = [{ ...like, connection: 'serial:COM7', status: 'elm327_found', adapter: 'ELM327 v1.5', baud: 38400 }];
  assert.equal((await call('find_adapter')).data.next_step, 'Found 1 adapter(s). Ask the user, then call use_adapter with connection serial:COM7.');
});

test('use_adapter only accepts serial port names and local-network WiFi addresses', async t => {
  const { call } = await session(t);
  for (const [connection, pattern] of [
    ['tcp:example.com:35000', /not a local network address/],
    ['tcp:8.8.8.8:35000', /not a local network address/],
    ['tcp:192.168.1.300:35000', /not a local network address/],
    ['serial:../../etc/passwd', /does not look like a serial port/],
  ]) {
    const { response, data } = await call('use_adapter', { connection });
    assert.equal(response.isError, true, connection);
    assert.match(data.error, pattern, connection);
    assert.match(data.error, /previous connection is still in use/);
  }
  assert.equal((await call('read_dtcs')).data.simulated, true);
});

test('local WiFi addresses and serial names pass the session check', async () => {
  const { sessionConnectionError } = await import('../dist/connection.js');
  for (const ok of ['mock', 'tcp:192.168.0.10:35000', 'tcp:10.0.0.5:35000', 'tcp:172.20.1.1:35000', 'tcp:[fe80::1]:35000', 'serial:COM5', 'serial:/dev/ttyUSB0', 'serial:/dev/cu.OBDII-SPPDev', 'serial:/dev/rfcomm0']) {
    assert.equal(sessionConnectionError(ok), undefined, ok);
  }
});

test('WiFi addresses are tried only when asked, with ATZ only', async t => {
  const tried = [];
  const wifiAdapter = (host, port) => ({
    describe: () => `tcp:${host}:${port}`,
    open: async () => {
      tried.push(`${host}:${port}`);
      if (host !== '192.168.0.10') throw new Error(`connect ECONNREFUSED ${host}:${port}`);
    },
    close: async () => {},
    sendRaw: async command => { tried.push(command); return 'ELM327 v1.5\r\r'; },
  });
  const base = { list: async () => [], openTcp: wifiAdapter, timeoutMs: 50 };
  const without = await findAdapters(base);
  assert.deepEqual(without.checked, []);
  assert.deepEqual(tried, [], 'no network connection unless asked');

  const withWifi = await findAdapters({ ...base, wifi: true });
  assert.deepEqual(tried, ['192.168.0.10:35000', 'ATZ', '192.168.0.74:23']);
  assert.deepEqual(withWifi.found.map(f => [f.connection, f.adapter]), [['tcp:192.168.0.10:35000', 'ELM327 v1.5']]);
  assert.deepEqual(withWifi.checked.map(c => [c.connection, c.status]), [['tcp:192.168.0.10:35000', 'elm327_found'], ['tcp:192.168.0.74:23', 'no_answer']]);
});

test('find_adapter passes include_wifi and suggests the WiFi step', async t => {
  const seen = [];
  const { client, call } = await session(t, { findAdapters: async options => { seen.push(options); return { found: [], checked: [], skipped: [] }; } });
  await call('find_adapter');
  const { data } = await call('find_adapter', { include_wifi: true });
  assert.deepEqual(seen, [{ wifi: false }, { wifi: true }]);
  assert.match(data.next_step, /Before the user joins that network, say that a second internet connection is needed.*call find_adapter with include_wifi true/);
  const { description } = (await client.listTools()).tools.find(tool => tool.name === 'find_adapter');
  assert.match(description, /say that a second internet connection is needed.*Once they have joined it, call this with include_wifi true/);
});

test('find_adapter passes include_ble and explains unrecognized devices', async t => {
  const seen = [];
  const { call } = await session(t, { findAdapters: async options => { seen.push(options); return { found: [], checked: [], skipped: [] }; } });
  const { data } = await call('find_adapter', { include_ble: true });
  assert.deepEqual(seen, [{ wifi: false, ble: true }]);
  assert.match(data.next_step, /If skipped lists a Bluetooth LE device the user recognizes/);
});

test('find_adapter explains a Bluetooth LE search: skipped devices, no pairing, the adapter in use and failed parts', async t => {
  let result;
  const { call } = await session(t, { findAdapters: async () => ({ found: [], checked: [], skipped: [], ...result }) });
  const next = async () => (await call('find_adapter', { include_ble: true })).data;
  const silent = { connection: 'ble:000000000001', description: 'OBDII', reason: 'test', status: 'error', detail: 'Timed out' };
  result = { checked: [silent], skipped: [{ connection: 'ble:000000000002', description: 'Unnamed Bluetooth LE device' }], notes: ['The "serialport" package is not installed'] };
  let data = await next();
  assert.match(data.next_step, /^A part of the search failed; notes gives the reason.*No adapter answered.*Bluetooth LE-only adapter must not be paired.*If skipped lists a Bluetooth LE device the user recognizes/);
  assert.deepEqual(data.notes, result.notes);

  const inUse = { connection: 'ble:d2e2f3010203', description: 'IOS-Vlink', reason: 'test', status: 'in_use' };
  result = { found: [inUse], checked: [inUse] };
  data = await next();
  assert.match(data.next_step, /^This session already uses ble:d2e2f3010203, so it was not checked again\. If it stopped answering, call reconnect\.$/);
  const usb = { connection: 'serial:COM5', description: null, reason: 'test', status: 'elm327_found', adapter: 'ELM327 v1.5', baud: 38400 };
  result = { found: [usb, inUse], checked: [usb, inUse] };
  assert.match((await next()).next_step, /already uses ble:d2e2f3010203.*To use serial:COM5 instead, ask the user, then call use_adapter\.$/);
});

test('closing the server closes the adapter that use_adapter chose', async t => {
  const closed = [];
  const { server, call } = await session(t, { connect: name => ({ mock: false, transport: { describe: () => name, open: async () => {}, close: async () => { closed.push(name); }, sendRaw: async c => (c === 'ATZ' ? 'ELM327 v1.5' : 'OK') } }) });
  assert.equal((await call('use_adapter', { connection: 'serial:COM5' })).data.connected, true);
  assert.deepEqual(closed, []);
  await server.close();
  assert.deepEqual(closed, ['serial:COM5']);
});

test('use_adapter refuses a Bluetooth LE device name', async t => {
  const { call } = await session(t);
  const { response, data } = await call('use_adapter', { connection: 'ble:IOS-Vlink' });
  assert.equal(response.isError, true);
  assert.match(data.error, /not a device name/);
});

test('a WiFi adapter on a real TCP socket is found', async t => {
  const { connection, commands } = await fakeWifiAdapter(t);
  const [, host, port] = /^tcp:(.+):(\d+)$/.exec(connection);
  const result = await findAdapters({ list: async () => [], wifi: true, wifiAddresses: [{ host, port: Number(port) }] });
  assert.deepEqual(result.found.map(f => f.connection), [connection]);
  assert.deepEqual(commands, ['ATZ']);
});

test('find_adapter leaves the USB or WiFi adapter alone that this session uses', async t => {
  const port = path => ({ connection: `serial:${path}`, path, description: null, manufacturer: null, vendor_id: '1a86', product_id: null, usb_serial_chip: 'CH340/CH341' });
  const opened = [];
  const probe = connection => ({ describe: () => connection, open: async () => { opened.push(connection); }, close: async () => {}, sendRaw: async () => 'ELM327 v1.5' });
  const search = (paths, inUse) => findAdapters({ list: async () => paths.map(port), open: path => probe(path), openTcp: host => probe(host), wifi: true, inUse });

  let result = await search(['COM5', 'COM7'], 'serial:COM5@38400');
  assert.deepEqual(result.checked.slice(0, 2).map(c => [c.connection, c.status]), [['serial:COM5', 'in_use'], ['serial:COM7', 'elm327_found']]);
  assert.deepEqual(opened.splice(0), ['COM7', '192.168.0.10', '192.168.0.74']);
  // macOS lists the same adapter as /dev/tty.X.
  result = await search(['/dev/tty.OBDII'], 'serial:/dev/cu.OBDII@38400');
  assert.equal(result.checked[0].status, 'in_use');
  result = await search([], 'tcp:192.168.0.10:35000');
  assert.deepEqual(result.found.map(c => [c.connection, c.status]), [['tcp:192.168.0.10:35000', 'in_use'], ['tcp:192.168.0.74:23', 'elm327_found']]);
  assert.deepEqual(opened, ['192.168.0.10', '192.168.0.74', '192.168.0.74']);
});

test('find_adapter names the connection in use only while it is open', async t => {
  const adapter = await fakeWifiAdapter(t);
  const seen = [];
  const { call } = await session(t, { findAdapters: async options => { seen.push(options.inUse); return { found: [], checked: [], skipped: [] }; } });
  await call('read_dtcs');
  await call('find_adapter');
  await call('use_adapter', { connection: adapter.connection });
  await call('find_adapter');
  const again = call('reconnect');
  await until(() => adapter.connections === 2);
  await call('find_adapter'); // while it is being opened
  assert.equal((await again).data.reconnected, true);
  await call('use_adapter', { connection: 'mock' });
  await call('find_adapter');
  assert.deepEqual(seen, [undefined, adapter.connection, adapter.connection, undefined]);
});

async function until(condition) {
  for (const end = Date.now() + 30000; !condition(); await new Promise(resolve => setTimeout(resolve, 2))) assert.ok(Date.now() < end, `waited in vain for ${condition}`);
}

test('a report that the user stopped ends, is not kept, and does not go on with the next car', async t => {
  const [first, second] = [await fakeWifiAdapter(t, { delay: 15 }), await fakeWifiAdapter(t, { scenario: 'healthy' })];
  const { client, call } = await session(t);
  await call('use_adapter', { connection: first.connection });
  const stop = new AbortController();
  const report = call('read_diagnostic_report', {}, { signal: stop.signal });
  await until(() => first.commands.includes('03'));
  stop.abort();
  await assert.rejects(report);
  await call('use_adapter', { connection: second.connection });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.ok(!second.commands.some(command => /^0/.test(command)), 'nothing is asked of the second car');
  const latest = JSON.parse((await client.readResource({ uri: 'obd2://report/latest' })).contents[0].text);
  assert.equal(latest.available, false);
  assert.equal((await call('read_diagnostic_report')).data.session_report_number, 1);
  await call('use_adapter', { connection: 'mock' });
});

test('a call that is running when the adapter is changed never mixes two cars, and the old connection stays closed', async t => {
  const [first, second] = [await fakeWifiAdapter(t, { silentAfter: 5 }), await fakeWifiAdapter(t, { scenario: 'healthy' })];
  const { call } = await session(t);
  await call('use_adapter', { connection: first.connection });
  const running = ['read_live_data', 'read_diagnostic_report', 'read_readiness'].map(name => call(name));
  await until(() => first.asked > 5);
  await call('use_adapter', { connection: second.connection });
  for (const { response, data } of await Promise.all(running)) {
    assert.equal(response.isError, true);
    assert.match(data.error, /adapter connection was changed/);
  }
  assert.equal(first.connections, 1, 'waiting requests do not open the old connection again');
  assert.match((await call('format_diagnostic_report')).data?.error ?? '', /No report has been collected/);
  await call('use_adapter', { connection: 'mock' });
});

test('approval to clear codes is for the car that was connected when the question was asked', async t => {
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { delete process.env.OBD2MCP_ENABLE_CLEAR; });
  const [first, second] = [await fakeWifiAdapter(t), await fakeWifiAdapter(t)];
  let answer;
  const { call } = await session(t, {}, () => new Promise(resolve => { answer = () => resolve({ action: 'accept', content: { approve: true } }); }));
  await call('use_adapter', { connection: first.connection });
  const cleared = call('clear_dtcs', { confirm: true });
  await until(() => answer);
  await call('use_adapter', { connection: second.connection });
  answer();
  const { response, data } = await cleared;
  assert.equal(response.isError, true);
  assert.match(data.error, /^Not cleared: the adapter connection was changed/);
  assert.ok(![...first.commands, ...second.commands].includes('04'));
  await call('use_adapter', { connection: 'mock' });
});

test('a reconnect that still waits when the adapter is changed opens nothing again and closes nothing new', async t => {
  const [first, second] = [await fakeWifiAdapter(t, { silentAfter: 0 }), await fakeWifiAdapter(t)];
  const { call } = await session(t);
  await call('use_adapter', { connection: first.connection });
  const waiting = [call('read_readiness'), call('reconnect')];
  await until(() => first.asked > 0);
  await call('use_adapter', { connection: second.connection });
  for (const { data } of await Promise.all(waiting)) assert.match(data.error, /adapter connection was changed/);
  assert.ok((await call('read_readiness')).data.readiness_monitors);
  assert.deepEqual([first.connections, second.connections], [1, 1]);
  await call('use_adapter', { connection: 'mock' });
});

test('an approval to clear codes does not count after the call was stopped', async t => {
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { delete process.env.OBD2MCP_ENABLE_CLEAR; });
  const adapter = await fakeWifiAdapter(t);
  let answer;
  const { call } = await session(t, {}, () => new Promise(resolve => { answer = () => resolve({ action: 'accept', content: { approve: true } }); }));
  await call('use_adapter', { connection: adapter.connection });
  const stop = new AbortController();
  const cleared = call('clear_dtcs', { confirm: true }, { signal: stop.signal });
  await until(() => answer);
  stop.abort();
  await assert.rejects(cleared);
  answer();
  await call('read_readiness'); // answered after anything that was sent before it
  assert.ok(!adapter.commands.includes('04'));
  await call('use_adapter', { connection: 'mock' });
});
