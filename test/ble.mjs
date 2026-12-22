import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { BleTransport, loadBle, parseBleId, scanBleDevices, selectBleLink } from '../dist/ble.js';
import { parseConnection, sessionConnectionError } from '../dist/connection.js';
import { findAdapters } from '../dist/discover.js';
import { Elm327 } from '../dist/elm327.js';

// Simulated Bluetooth devices only: this does not show that a real adapter works.
const ID = 'd2e2f3010203';
const long = short => `0000${short}00001000800000805f9b34fb`;

class Characteristic extends EventEmitter {
  constructor(uuid, properties) { super(); this.uuid = uuid; this.properties = properties; this.subscribed = false; this.writes = []; }
  async subscribeAsync() { this.subscribed = true; }
  async writeAsync(data, withoutResponse) {
    assert.equal(this.busy ?? false, false, 'writes never overlap');
    this.busy = true;
    await new Promise(resolve => setImmediate(resolve));
    this.busy = false;
    this.writes.push({ text: data.toString('latin1'), withoutResponse });
    this.onWrite?.(data.toString('latin1'));
  }
}

/** An adapter that answers like an ELM327, splitting answers into small notifications. */
function device({ id = ID, name = 'IOS-Vlink', service = '18f0', notify = '2af0', write = '2af1', writeProperties = ['write'], serviceUuids = [], answer } = {}) {
  const notifier = new Characteristic(notify, ['notify']);
  const writer = notify === write ? notifier : new Characteristic(write, writeProperties);
  if (writer === notifier) writer.properties = ['notify', ...writeProperties];
  const peripheral = Object.assign(new EventEmitter(), {
    id, state: 'disconnected', calls: [], notifier, writer,
    advertisement: { localName: name, serviceUuids },
    async connectAsync() { this.calls.push('connect'); this.state = 'connected'; },
    cancelConnect() { this.calls.push('cancel'); this.state = 'disconnected'; },
    async disconnectAsync() { this.calls.push('disconnect'); this.state = 'disconnected'; this.emit('disconnect'); },
    async discoverAllServicesAndCharacteristicsAsync() {
      return { services: [{ uuid: '180a', characteristics: [new Characteristic('2a29', ['read'])] }, { uuid: service, characteristics: writer === notifier ? [notifier] : [notifier, writer] }] };
    },
  });
  let pending = '';
  writer.onWrite = text => {
    pending += text;
    if (!pending.endsWith('\r')) return;
    const command = pending.slice(0, -1);
    pending = '';
    const reply = (answer ?? (c => (c === 'ATZ' ? '\r\rELM327 v2.3\r\r>' : 'OK\r\r>')))(command);
    if (reply === null) return;
    for (let i = 0; i < reply.length; i += 5) notifier.emit('data', Buffer.from(reply.slice(i, i + 5), 'latin1'), true);
  };
  return peripheral;
}

function central(devices, overrides = {}) {
  return Object.assign(new EventEmitter(), {
    calls: [],
    async waitForPoweredOnAsync() {},
    async startScanningAsync() {
      this.calls.push('start');
      setImmediate(() => devices.forEach(d => this.emit('discover', d)));
    },
    async stopScanningAsync() { this.calls.push('stop'); },
    ...overrides,
  });
}
const transport = (radio, options = {}) => new BleTransport(ID, { load: async () => radio, scanTimeoutMs: 60, connectTimeoutMs: 500, ...options });

test('BLE device IDs are normalized and names are refused', () => {
  assert.equal(parseBleId('D2:E2:F3:01:02:03'), ID);
  assert.equal(parseBleId('d2-e2-f3-01-02-03'), ID);
  assert.equal(parseBleId(' D2E2F3010203 '), ID);
  assert.equal(parseBleId('E7810A71-73AE-499D-8C15-FAA9AEF0C3F2'), 'e7810a7173ae499d8c15faa9aef0c3f2');
  for (const bad of ['', 'IOS-Vlink', 'OBDII', 'd2:e2:f3:01:02', 'd2:e2-f3:01:02:03', '/dev/ttyUSB0']) assert.equal(parseBleId(bad), undefined, bad);
});

test('ble connections are parsed and limited to a device ID', () => {
  const { transport: parsed, mock } = parseConnection(['--connection', 'ble:D2:E2:F3:01:02:03'], {});
  assert.equal(parsed.describe(), `ble:${ID}`);
  assert.equal(mock, false);
  assert.equal(sessionConnectionError(`ble:${ID}`), undefined);
  assert.throws(() => parseConnection(['--connection', 'ble:IOS-Vlink'], {}), /not a device name/);
});

test('only known serial layouts are used', () => {
  const services = (service, notify, write, properties = ['write']) => [{ uuid: service, characteristics: [new Characteristic(notify, ['notify']), new Characteristic(write, properties)] }];
  assert.equal(selectBleLink(services('18f0', '2af0', '2af1')).withoutResponse, false);
  assert.equal(selectBleLink(services(long('fff0'), long('fff1'), long('fff2'), ['writeWithoutResponse'])).withoutResponse, true);
  assert.equal(selectBleLink(services('180f', '2a19', '2a1a')), undefined, 'an unknown writable characteristic is never used');
  assert.equal(selectBleLink(services('fff0', 'fff1', 'fff2', ['read'])), undefined);
  assert.equal(selectBleLink([{ uuid: 'fff0', characteristics: null }]), undefined);
  const both = new Characteristic('ffe1', ['notify', 'writeWithoutResponse']);
  assert.equal(selectBleLink([{ uuid: 'ffe0', characteristics: [both] }]).write, both);
});

for (const layout of [
  { service: '18f0', notify: '2af0', write: '2af1' },
  { service: 'fff0', notify: 'fff1', write: 'fff2', writeProperties: ['writeWithoutResponse'] },
  { service: 'ffe0', notify: 'ffe1', write: 'ffe1' },
]) {
  test(`an ELM327 session runs over BLE service ${layout.service}`, async () => {
    const adapter = device(layout);
    const radio = central([device({ id: 'ffffffffffff', name: 'Watch' }), adapter]);
    const elm = new Elm327(transport(radio));
    assert.equal(await elm.init(), 'ELM327 v2.3');
    assert.equal(await elm.at('AT@1'), 'OK');
    assert.deepEqual(radio.calls, ['start', 'stop'], 'scanning stops before connecting');
    assert.equal(radio.listenerCount('discover'), 0);
    assert.ok(adapter.writer.writes.every(w => w.withoutResponse === (layout.writeProperties !== undefined)));
    await elm.close();
    assert.deepEqual(adapter.calls, ['connect', 'disconnect']);
    assert.equal(adapter.notifier.listenerCount('data'), 0);
    assert.equal(adapter.listenerCount('disconnect'), 0);
  });
}

test('long commands are split into 20-byte packets, in order', async () => {
  const adapter = device();
  const ble = transport(central([adapter]));
  await ble.open();
  const command = 'AT' + 'X'.repeat(43);
  assert.match(await ble.sendRaw(command), /OK/);
  assert.deepEqual(adapter.writer.writes.map(w => w.text.length), [20, 20, 6]);
  assert.equal(adapter.writer.writes.map(w => w.text).join(''), command + '\r');
  await ble.close();
});

test('a dropped link fails the request and the same transport can reconnect', async () => {
  let silent = true;
  const adapter = device({ answer: () => (silent ? null : 'OK\r>') });
  const ble = transport(central([adapter]));
  await ble.open();
  const waiting = ble.sendRaw('ATI');
  setImmediate(() => { adapter.state = 'disconnected'; adapter.emit('disconnect'); });
  await assert.rejects(waiting, /Bluetooth LE adapter connection closed/);
  await assert.rejects(ble.sendRaw('ATI'), /unusable/);
  await ble.close();
  silent = false;
  await ble.open();
  assert.match(await ble.sendRaw('ATI'), /OK/);
  await ble.close();
  assert.equal(adapter.notifier.listenerCount('data'), 0);
});

test('an unknown device is disconnected without sending anything', async () => {
  const adapter = device({ service: '180f', notify: '2a19', write: '2a1a' });
  await assert.rejects(transport(central([adapter])).open(), /nothing was sent/);
  assert.deepEqual(adapter.writer.writes, []);
  assert.deepEqual(adapter.calls, ['connect', 'disconnect']);
});

test('an adapter that is not nearby, Bluetooth that is off and a failed scan are explained', async () => {
  const radio = central([device({ id: 'ffffffffffff' })]);
  await assert.rejects(transport(radio).open(), /was not found nearby/);
  assert.deepEqual(radio.calls, ['start', 'stop']);
  await assert.rejects(transport(central([], { waitForPoweredOnAsync: async () => { throw new Error('Timeout'); } })).open(), /Bluetooth is off, missing, or this program is not allowed/);
  await assert.rejects(transport(central([], { startScanningAsync: async () => { throw new Error('scan failed'); } })).open(), /scan failed/);
});

test('a connection attempt that hangs is given up and cancelled', async () => {
  const adapter = device();
  adapter.connectAsync = function () { this.calls.push('connect'); this.state = 'connecting'; return new Promise(() => undefined); };
  const ble = transport(central([adapter]), { connectTimeoutMs: 80 });
  await assert.rejects(ble.open(), /Timed out after 80 ms connecting to the Bluetooth LE adapter/);
  assert.deepEqual(adapter.calls, ['connect', 'cancel']);
});

test('closing while the connection is still being made does not leave it open', async () => {
  const adapter = device();
  let finish;
  adapter.connectAsync = function () { this.calls.push('connect'); return new Promise(resolve => { finish = () => { this.state = 'connected'; resolve(); }; }); };
  const ble = transport(central([adapter]));
  const opening = ble.open();
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  await ble.close();
  finish();
  await assert.rejects(opening, /connection closed/);
  assert.equal(adapter.state, 'disconnected');
  assert.equal(adapter.calls.at(-1), 'disconnect');
});

test('a missing Bluetooth package says what to do; other load errors keep their text', async () => {
  const missing = Object.assign(new Error("Cannot find package '@stoprocent/noble' imported from x"), { code: 'ERR_MODULE_NOT_FOUND' });
  await assert.rejects(loadBle(async () => { throw missing; }), /optional dependency.*docs\/adapters\.md/s);
  await assert.rejects(loadBle(async () => { throw new Error('No native build was found'); }), /Could not start Bluetooth LE: No native build was found/);
});

test('scanning lists possible adapters only, and leaves other devices out', async () => {
  const radio = central([
    device({ id: '000000000001', name: 'Anna’s Watch' }),
    device({ id: '000000000002', name: '', serviceUuids: ['fff0'] }),
    device({ id: '000000000003', name: 'IOS-Vlink' }),
    device({ id: '000000000004', name: 'OBDII\u0007' }),
  ]);
  const devices = await scanBleDevices({ load: async () => radio, timeoutMs: 30 });
  assert.deepEqual(devices, [
    { connection: 'ble:000000000003', name: 'IOS-Vlink', likely: true },
    { connection: 'ble:000000000004', name: 'OBDII', likely: true },
    { connection: 'ble:000000000002', name: null, likely: false },
  ]);
  assert.deepEqual(radio.calls, ['start', 'stop']);
});

test('find_adapter looks for BLE adapters only when asked, and contacts only likely ones', async () => {
  const adapter = device();
  const opened = [];
  const options = {
    list: async () => [],
    scanBle: async () => [{ connection: `ble:${ID}`, name: 'IOS-Vlink', likely: true }, { connection: 'ble:000000000002', name: null, likely: false }],
    openBle: id => { opened.push(id); return transport(central([adapter])); },
  };
  assert.deepEqual((await findAdapters(options)).checked, []);
  assert.deepEqual(opened, []);
  const result = await findAdapters({ ...options, ble: true });
  assert.deepEqual(opened, [ID]);
  assert.deepEqual(result.found.map(f => [f.connection, f.adapter, f.description]), [[`ble:${ID}`, 'ELM327 v2.3', 'IOS-Vlink']]);
  assert.deepEqual(result.skipped, [{ connection: 'ble:000000000002', description: 'Unnamed Bluetooth LE device' }]);
  assert.deepEqual(adapter.writer.writes.map(w => w.text), ['ATZ\r'], 'only the identification command is sent');
  assert.equal(adapter.state, 'disconnected');
});
