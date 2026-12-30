import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BleTransport, loadBle, parseBleId, scanBleDevices, selectBleLink } from '../dist/ble.js';
import { parseConnection, sessionConnectionError } from '../dist/connection.js';
import { adapterCandidates, BLE_PROBE, findAdapters } from '../dist/discover.js';
import { Elm327 } from '../dist/elm327.js';
import { errorHint } from '../dist/hints.js';
import { bleRequest } from '../dist/web.js';
import { Characteristic, Device, ID, Radio } from './ble-fakes.mjs';

// Simulated Bluetooth devices only: this does not show that a real adapter works.
const long = short => `0000${short}00001000800000805f9b34fb`;
const nordic = digit => `6e40000${digit}b5a3f393e0a9e50e24dcca9e`;
const device = options => new Device(options);
const central = (devices, options) => new Radio(devices, options);
/** Connections are closed after the test, so that one that fails does not block the adapter for the next. */
function transport(t, radio, options = {}) {
  const ble = new BleTransport(ID, { load: async () => radio, scanTimeoutMs: 2000, connectTimeoutMs: 5000, ...options });
  t.after(() => ble.close());
  return ble;
}
/** A session on the radio, and find_adapter on the same radio, as in one server process. */
function session(t, radio) {
  const elm = new Elm327(new BleTransport(ID, { load: async () => radio }));
  t.after(() => elm.close());
  return elm;
}
const search = (radio, options = {}) => findAdapters({
  list: async () => [], ble: true,
  scanBle: () => scanBleDevices({ load: async () => radio, timeoutMs: 150 }),
  openBle: id => new BleTransport(id, { ...BLE_PROBE, load: async () => radio }),
  ...options,
});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition) {
  for (const end = Date.now() + 30000; !condition(); await wait(1)) assert.ok(Date.now() < end, `waited in vain for ${condition}`);
}

/** Real limits without waiting for them: the test moves the clock. */
function clock(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  t.mock.method(performance, 'now', () => Date.now());
  const idle = () => new Promise(resolve => setImmediate(resolve));
  const pass = async (ms, step = 50) => {
    await idle(); // what was called just before has to begin first
    for (let passed = 0; passed < ms; passed += step) {
      t.mock.timers.tick(step);
      await idle();
    }
  };
  // A test that fails can leave a scan behind, and the next tests would wait for its end.
  t.after(async () => { await pass(60000, 1000); t.mock.timers.reset(); });
  return pass;
}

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
  { service: 'ffe0', notify: 'ffe1', write: 'ffe1', notifyProperties: ['indicate'] },
  { service: nordic(1), notify: nordic(3), write: nordic(2) },
]) {
  test(`an ELM327 session runs over BLE service ${layout.service}${layout.notifyProperties ? ` (${layout.notifyProperties})` : ''}`, async t => {
    const adapter = device(layout);
    const radio = central([device({ id: 'ffffffffffff', name: 'Watch' }), adapter]);
    const elm = new Elm327(transport(t, radio));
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

test('long commands are split into 20-byte packets, in order', async t => {
  const adapter = device();
  const ble = transport(t, central([adapter]));
  await ble.open();
  const command = 'AT' + 'X'.repeat(43);
  assert.match(await ble.sendRaw(command), /OK/);
  assert.deepEqual(adapter.writer.writes.map(w => w.text.length), [20, 20, 6]);
  assert.equal(adapter.writer.writes.map(w => w.text).join(''), command + '\r');
  await ble.close();
});

test('NUL bytes are left out', async t => {
  const ble = transport(t, central([device({ answer: () => '\0OK\r\0\r>' })]));
  await ble.open();
  assert.equal(await ble.sendRaw('ATI'), 'OK\r\r');
  await ble.close();
});

test('a dropped link fails the request and the same transport can reconnect', async t => {
  let silent = true;
  const adapter = device({ answer: () => (silent ? null : 'OK\r>') });
  const ble = transport(t, central([adapter]));
  await ble.open();
  const waiting = ble.sendRaw('ATI');
  setImmediate(() => adapter.drop());
  await assert.rejects(waiting, /Bluetooth LE adapter connection closed/);
  await assert.rejects(ble.sendRaw('ATI'), /unusable/);
  await ble.close();
  silent = false;
  await ble.open();
  assert.match(await ble.sendRaw('ATI'), /OK/);
  await ble.close();
  assert.equal(adapter.notifier.listenerCount('data'), 0);
});

test('an unknown device is disconnected without sending anything, and its services are shown', async t => {
  const adapter = device({ service: long('ae30'), notify: 'ae02', write: 'ae01' });
  await assert.rejects(transport(t, central([adapter])).open(), /\(services: 180a, ae30\), so nothing was sent to it.*please report/);
  assert.deepEqual(adapter.writer.writes, []);
  assert.deepEqual(adapter.calls, ['connect', 'disconnect']);
});

test('an adapter that is not nearby and a failed scan are explained', async t => {
  const radio = central([device({ id: 'ffffffffffff' })]);
  await assert.rejects(transport(t, radio, { scanTimeoutMs: 60 }).open(), /was not found nearby/);
  assert.deepEqual(radio.calls, ['start', 'stop']);
  await assert.rejects(transport(t, central([], { startScanningAsync: async () => { throw new Error('scan failed'); } })).open(), /Could not search for Bluetooth LE devices: scan failed\. Check that Bluetooth is on/);
});

test('Bluetooth that cannot be used is explained with the reason, also the second time', async t => {
  const off = central([], { state: 'unauthorized', waitForPoweredOnAsync: async () => { throw new Error('Timeout waiting for Noble to be powered on'); } });
  await assert.rejects(transport(t, off).open(), /Bluetooth is off, missing, or this program is not allowed to use it \(unauthorized\)\. Turn Bluetooth on/);
  // The library starts only once: after a failed start, later calls just time out.
  const failing = message => {
    const errors = [new Error(message), new Error('Timeout waiting for Noble to be powered on')];
    return central([], { state: 'unknown', waitForPoweredOnAsync: async () => { throw errors.shift(); } });
  };
  const broken = failing('No such device');
  const bluez = failing('noble dbus backend requires the "dbus-next" package. Install it with: npm install dbus-next');
  for (let i = 0; i < 2; i++) {
    await assert.rejects(transport(t, broken).open(), /\(No such device\)/);
    await assert.rejects(transport(t, bluez).open(), error => {
      assert.match(error.message, /also needs the "dbus-next" package.*docs\/adapters\.md/);
      assert.doesNotMatch(error.message, /Bluetooth is off|npm install/);
      return true;
    });
  }
});

test('library errors come with a next step', async t => {
  const next = /Could not connect to the Bluetooth LE adapter: (connection failed|Disconnected unknown)\. Keep it plugged in .*disconnect it from any phone app.*docs\/troubleshooting\.md\.$/;
  for (const behavior of [{ refuse: 'connection failed' }, { dropsOnDiscovery: true }]) {
    const adapter = device(behavior);
    await assert.rejects(transport(t, central([adapter])).open(), next);
    assert.equal(adapter.link, false);
  }
  const adapter = device();
  const ble = transport(t, central([adapter]));
  await ble.open();
  adapter.refuseWrites = 'Write not permitted';
  await assert.rejects(ble.sendRaw('ATI'), error => {
    assert.equal(error.message, 'Bluetooth LE adapter did not accept the data: Write not permitted');
    assert.match(errorHint(error.message), /no phone app is connected/);
    return true;
  });
  await ble.close();
});

test('a connection attempt that hangs is given up and cancelled', async t => {
  const adapter = device({ hang: true });
  const ble = transport(t, central([adapter]), { connectTimeoutMs: 300 });
  await assert.rejects(ble.open(), /Timed out after 300 ms connecting to the Bluetooth LE adapter/);
  assert.deepEqual(adapter.calls, ['connect', 'cancel']);
});

for (const late of [false, true]) {
  test(`closing while the connection is still being made does not leave it open${late ? ', even when the system completes it' : ''}`, async t => {
    const pass = clock(t);
    const adapter = device({ connectMs: 100, late });
    const ble = transport(t, central([adapter]));
    const opening = assert.rejects(ble.open(), /connection closed/);
    await pass(50);
    assert.equal(adapter.state, 'connecting');
    await ble.close();
    await opening;
    assert.equal(adapter.link, false);
    await pass(200);
    assert.deepEqual(adapter.calls, late ? ['connect', 'cancel', 'disconnect'] : ['connect', 'cancel']);
    assert.equal(adapter.link, false);
  });
}

for (const [advertiseMs, doing, calls] of [[1500, 'scans', ['connect', 'cancel', 'disconnect', 'connect']], [0, 'connects', ['connect', 'cancel', 'connect']]]) {
  test(`a link the system completes after the attempt was given up does not block the next one while that ${doing}`, async t => {
    const pass = clock(t);
    const adapter = device({ advertiseMs, connectMs: 1000, late: true });
    const radio = central([adapter]);
    const [first, second] = [session(t, radio), session(t, radio)];
    const opening = assert.rejects(first.init(), /connection closed/);
    await pass(advertiseMs + 200);
    await first.close();
    await opening;
    let answer;
    second.init().then(identity => { answer = identity; }, error => { answer = error.message; });
    await pass(4000);
    assert.equal(answer, 'ELM327 v2.3');
    assert.deepEqual(adapter.calls, calls);
    const ended = second.close();
    await pass(100);
    await ended;
    assert.equal(adapter.link, false);
  });
}

test('every close() waits until the link is gone', async t => {
  const adapter = device({ disconnectMs: 50 });
  const ble = transport(t, central([adapter]));
  await ble.open();
  void ble.close();
  await ble.close();
  assert.equal(adapter.link, false);
});

test('closing just when the adapter was found does not connect to it', async t => {
  const adapter = device();
  const radio = central([adapter]);
  const ble = transport(t, radio);
  const stop = radio.stopScanningAsync;
  radio.stopScanningAsync = function () { void ble.close(); return stop.call(this); };
  await assert.rejects(ble.open(), /connection closed/);
  await wait(20);
  assert.deepEqual(adapter.calls, []);
});

for (const [behavior, label] of [[{ name: 'Dongle' }, 'does not advertise'], [{ advertisesWhileConnected: true }, 'still advertises'], [{ bluez: true }, 'is listed by BlueZ']]) {
  test(`find_adapter reports the connected adapter without touching it when it ${label}`, async t => {
    const adapter = device(behavior);
    const radio = central([device({ id: '000000000002', name: 'OBDII' }), adapter]);
    const live = session(t, radio);
    await live.init();
    adapter.writer.writes = [];
    const result = await search(radio);
    assert.deepEqual(result.found.map(f => [f.connection, f.description, f.status]), [[`ble:${ID}`, behavior.name ?? 'IOS-Vlink', 'in_use'], ['ble:000000000002', 'OBDII', 'elm327_found']]);
    assert.deepEqual(adapter.writer.writes, []);
    assert.equal(await live.at('ATI'), 'ELM327 v2.3', 'the session still works');
    assert.deepEqual(adapter.calls, ['connect']);
    await live.close();
    assert.equal((await search(radio)).found.some(f => f.status === 'in_use'), false, 'after closing, it is a device like any other');
  });
}

test('a second connection to an adapter in use is refused and leaves the first one alone', async t => {
  const adapter = device({ advertisesWhileConnected: true, connectMs: 30 });
  const radio = central([adapter]);
  const first = session(t, radio);
  const connecting = first.init();
  await until(() => radio.calls.length);
  await assert.rejects(session(t, radio).init(), /already uses this Bluetooth LE adapter/);
  // The same during a search that began before this session wanted the adapter.
  const result = await search(radio, { scanBle: async () => [{ connection: `ble:${ID}`, name: 'IOS-Vlink', likely: true }] });
  assert.deepEqual(result.found.map(f => f.status), ['in_use']);
  await connecting;
  await assert.rejects(session(t, radio).init(), /already uses this Bluetooth LE adapter/);
  assert.equal(await first.at('ATI'), 'ELM327 v2.3');
  assert.deepEqual(adapter.calls, ['connect']);
  await first.close();
});

test('a read and a second search wait for a check by find_adapter', async t => {
  const adapter = device({ connectMs: 30 });
  const radio = central([adapter]);
  const searches = [search(radio), search(radio)];
  await until(() => adapter.calls.length);
  const live = session(t, radio);
  assert.equal(await live.init(), 'ELM327 v2.3');
  for (const { found } of await Promise.all(searches)) assert.equal(found.length, 1);
  assert.equal(await live.at('ATI'), 'ELM327 v2.3');
  await live.close();
});

test('at whatever moment an attempt is given up, the adapter is free for the next one', async t => {
  const radio = central([device()]);
  for (let moment = 0; moment < 40; moment++) {
    const scan = scanBleDevices({ load: async () => radio, timeoutMs: 20 }); // others wait for their turn behind it
    const [first, second] = [transport(t, radio), transport(t, radio)];
    const given = first.open().catch(() => undefined);
    for (let i = 0; i < moment; i++) await null;
    void first.close();
    await assert.doesNotReject(second.open(), `closed after ${moment} steps`);
    await second.close();
    await Promise.all([given, scan]);
  }
});

for (const disconnectMs of [2300, 8000]) {
  test(`a new connection waits until the old link is gone (${disconnectMs} ms)`, async t => {
    const pass = clock(t);
    const adapter = device({ bluez: true, disconnectMs });
    const radio = central([adapter]);
    const [first, second] = [session(t, radio), session(t, radio)];
    const opened = first.init();
    await pass(500);
    await opened;
    let closed = false;
    void first.close().then(() => { closed = true; });
    const reopened = second.init();
    await pass(2200);
    assert.equal(closed, false, 'close() gives BlueZ the time it needs');
    await pass(disconnectMs - 2300);
    assert.equal(closed, disconnectMs > 6000, 'but not without end');
    assert.deepEqual([adapter.link, adapter.calls, radio.calls], [true, ['connect', 'disconnect'], ['start', 'stop']]);
    await pass(800);
    assert.equal(await reopened, 'ELM327 v2.3');
    assert.equal(await second.at('ATI'), 'ELM327 v2.3');
    const ended = second.close();
    await pass(disconnectMs + 100);
    await ended;
  });
}

test('an adapter can be used again even if the end of its link is never reported', async t => {
  const pass = clock(t);
  const adapter = device();
  const radio = central([adapter]);
  const live = session(t, radio);
  const opened = live.init();
  await pass(500);
  await opened;
  adapter.disconnectAsync = function () { this.link = false; this.state = 'disconnecting'; return new Promise(() => undefined); };
  const again = live.reconnect();
  await pass(24000);
  assert.equal(await again, 'ELM327 v2.3');
  delete adapter.disconnectAsync;
  const ended = live.close();
  await pass(200);
  await ended;
});

test('a device scan and a connection at the same time do not end each other\'s scan', async t => {
  const pass = clock(t);
  const scan = (radio, timeoutMs) => scanBleDevices({ load: async () => radio, timeoutMs });
  const other = device({ id: '000000000002', name: 'OBDII', advertiseMs: 80 });
  const radio = central([device({ advertiseMs: 40 }), other]);
  const live = session(t, radio);
  // The connection finds its adapter while the device scan still has to see the other one.
  const both = Promise.all([scan(radio, 300), live.init()]);
  await pass(1000, 5);
  const [devices, identity] = await both;
  assert.deepEqual(devices.map(d => d.name), ['IOS-Vlink', 'OBDII']);
  assert.equal(identity, 'ELM327 v2.3');
  assert.deepEqual(radio.calls, ['start', 'stop', 'start', 'stop']);
  const ended = live.close();
  await pass(100);
  await ended;
  // The device scan is over before the adapter advertises.
  const slow = central([device({ advertiseMs: 200 })]);
  const patient = session(t, slow);
  const again = Promise.all([patient.init(), scan(slow, 50)]);
  await pass(1000, 5);
  assert.equal((await again)[0], 'ELM327 v2.3');
  const over = patient.close();
  await pass(100);
  await over;
});

test('close() ends its own scan at once, and only that one', async t => {
  const pass = clock(t);
  const radio = central([]); // nothing in range yet, so a scan would take its full time
  const [first, second, third] = [transport(t, radio), transport(t, radio), transport(t, radio)];
  const running = assert.rejects(first.open(), /connection closed/);
  await pass(50);
  await first.close(); // while it scans
  await running;
  await pass(100);
  assert.equal(radio.scanning, null);
  radio.devices.push(device({ advertiseMs: 200 }));
  const scan = scanBleDevices({ load: async () => radio, timeoutMs: 600 });
  const waiting = assert.rejects(second.open(), /connection closed/);
  await pass(50);
  await second.close(); // while it waits for its turn
  await waiting;
  assert.notEqual(radio.scanning, null, 'the other scan goes on');
  await pass(600);
  assert.deepEqual((await scan).map(d => d.name), ['IOS-Vlink']);
  const opened = third.open();
  await pass(500);
  await opened;
  assert.deepEqual(radio.calls, ['start', 'stop', 'start', 'stop', 'start', 'stop']);
  const ended = third.close();
  await pass(100);
  await ended;
});

test('a scan that is closed while it is still starting does not go on', async t => {
  const radio = central([device()], { startMs: 150 });
  const ble = transport(t, radio);
  const opening = assert.rejects(ble.open(), /connection closed/);
  await wait(5);
  await ble.close();
  await opening;
  await wait(300);
  assert.equal(radio.scanning, null);
});

test('a missing Bluetooth package says what to do; other load errors keep their first line only', async () => {
  const missing = Object.assign(new Error("Cannot find package '@stoprocent/noble' imported from x"), { code: 'ERR_MODULE_NOT_FOUND' });
  await assert.rejects(loadBle(async () => { throw missing; }), /optional dependency.*docs\/adapters\.md/s);
  // Whoever stands at the car without it can read in a browser: which ones, and that nobody has tried it.
  await assert.rejects(loadBle(async () => { throw missing; }), /tools\/obd2-reader\.html in Chrome or Edge on Windows or macOS, or in Chrome on an Android phone \(not on an iPhone; on Linux, Chrome needs a special setting\)\. Do not pair the adapter\..*Nobody has tried that with a real adapter yet\./);
  await assert.rejects(loadBle(async () => { throw new Error('No native build was found for platform=win32\n    loaded from: C:\\Users\\alice\\obd2-mcp\n'); }), error => {
    assert.equal(error.message, 'Could not start Bluetooth LE: No native build was found for platform=win32. See docs/troubleshooting.md.');
    return true;
  });
});

test('scanning lists possible adapters only, and leaves other devices out', async () => {
  const radio = central([
    device({ id: '000000000001', name: 'Anna’s Watch' }),
    device({ id: '000000000002', name: '', serviceUuids: ['fff0'] }),
    device({ id: '000000000003', name: 'IOS-Vlink' }),
    device({ id: '000000000004', name: 'OBDII\u0007' }),
  ]);
  const devices = await scanBleDevices({ load: async () => radio, timeoutMs: 150 });
  assert.deepEqual(devices, [
    { connection: 'ble:000000000003', name: 'IOS-Vlink', likely: true },
    { connection: 'ble:000000000004', name: 'OBDII', likely: true },
    { connection: 'ble:000000000002', name: null, likely: false },
  ]);
  assert.deepEqual(radio.calls, ['start', 'stop']);
});

test('adapter names are recognized, but not inside other words', async () => {
  const names = async list => (await scanBleDevices({ load: async () => central(list.map((name, i) => device({ id: String(i).padStart(12, '0'), name }))), timeoutMs: 150 })).map(d => d.name);
  const adapters = ['iOBD2', 'OBDII', 'OBD2', 'EOBD', 'OBDLink CX', 'V-LINK', 'vLinker MC-IOS', 'IOS-Vlink', 'Android-Vlink', 'VEEPEAK', 'Vgate iCar Pro', 'ELM327', 'ELM 327 v1.5', 'BLE_OBD', 'Viecar', 'Carista', 'KONNWEI'];
  assert.deepEqual((await names(adapters)).sort(), [...adapters].sort());
  assert.deepEqual(await names(['BobDesk', 'JacobD’s AirPods', 'MobDevice', 'TVLink-4F', 'LiveLink']), []);
});

test('the names of Vgate adapters in the guide are recognized, and their usual layout is chosen', async () => {
  const names = async list => (await scanBleDevices({ load: async () => central(list.map((name, i) => device({ id: String(i).padStart(12, '0'), name }))), timeoutMs: 150 })).map(d => d.name);
  const guide = readFileSync(new URL('../docs/adapters.md', import.meta.url), 'utf8'), { filters } = bleRequest();
  for (const [heading, end] of [['### Two names for one adapter', '### Bluetooth LE-only adapters'], ['### 名前が2つ出るアダプタ', '### Bluetooth LE専用アダプタ']]) {
    const rows = guide.split(heading)[1].split(end)[0].split('\n').filter(line => /^\| (?:iCar|vLinker)/.test(line)).map(line => line.split('|').slice(2, 4).map(cell => [...cell.matchAll(/`([^`]+)`/g)].map(([, name]) => name)));
    // Made before September 2020: another name for the same.
    const classic = rows.flatMap(([names]) => names), le = [...rows.flatMap(([, names]) => names), 'vLinker MC+', 'vLinker BM+', 'vLinker FD+'];
    assert.deepEqual([classic.length, le.length], [7, 7]);
    assert.deepEqual((await names(le)).sort(), [...le].sort());
    for (const name of le) assert.ok(filters.some(({ namePrefix }) => namePrefix && name.startsWith(namePrefix)), `the dialog of the browser: ${name}`);
    // macOS calls the port of a paired adapter by its name.
    const ports = classic.map(name => ({ path: `/dev/cu.${name.replaceAll(' ', '')}` }));
    assert.deepEqual(adapterCandidates(ports).candidates.map(({ port }) => port), ports);
  }
  // Each of the LE models has a second service with one characteristic for both directions. It is left alone.
  const second = { uuid: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', characteristics: [new Characteristic('bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'])] };
  const usual = { uuid: long('18f0'), characteristics: [new Characteristic(long('2af0'), ['notify', 'indicate']), new Characteristic(long('2af1'), ['write', 'writeWithoutResponse'])] };
  assert.deepEqual([selectBleLink([second, usual]).write, selectBleLink([second])], [usual.characteristics[1], undefined]);
});

test('find_adapter looks for BLE adapters only when asked, and contacts only likely ones', async t => {
  const adapter = device();
  const opened = [];
  const options = {
    list: async () => [],
    scanBle: async () => [{ connection: `ble:${ID}`, name: 'IOS-Vlink', likely: true }, { connection: 'ble:000000000002', name: null, likely: false }],
    openBle: id => { opened.push(id); return transport(t, central([adapter])); },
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

test('a BLE adapter under another name is reported like one on a serial port', async t => {
  const adapter = device({ name: 'OBDII', answer: () => '\r\rOBDII v1.5\r\r>' });
  const { found, checked } = await search(central([adapter]));
  assert.deepEqual([found, checked.map(c => [c.connection, c.status, c.adapter])], [[], [[`ble:${ID}`, 'elm327_like', 'OBDII v1.5']]]);
  assert.deepEqual(adapter.writer.writes.map(w => w.text), ['ATZ\r']);
});

test('an adapter that loses the first ATZ of every connection is found and can be used', async t => {
  const pass = clock(t);
  let count = 0;
  const answer = command => (command !== 'ATZ' ? 'OK\r\r>' : count++ % 2 ? '\r\rELM327 v2.3\r\r>' : null);
  const adapter = device({ answer });
  const radio = central([adapter]);
  const searched = search(radio);
  await pass(6000);
  assert.deepEqual((await searched).found.map(f => f.adapter), ['ELM327 v2.3']);
  const live = session(t, radio);
  const started = live.init();
  await pass(8000);
  assert.equal(await started, 'ELM327 v2.3');
  assert.deepEqual(adapter.writer.writes.map(w => w.text.trim()), ['ATZ', 'ATZ', 'ATZ', 'ATZ', 'ATRV', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0']);
  const ended = live.close();
  await pass(100);
  await ended;
});

test('one part of the search that fails does not hide what the others find', async () => {
  const usb = { list: async () => [{ connection: 'serial:COM5', path: 'COM5', description: 'USB-SERIAL CH340 (COM5)', manufacturer: null, usb_serial_chip: 'CH340/CH341' }], open: () => ({ open: async () => {}, close: async () => {}, sendRaw: async () => 'ELM327 v1.5' }) };
  const off = { scanBle: async () => { throw new Error('Bluetooth is off'); } };
  const noSerial = { list: async () => { throw new Error('The "serialport" package is not installed'); } };
  const radio = central([device()]);

  const withUsb = await search(radio, { ...usb, ...off });
  assert.deepEqual([withUsb.found.map(f => f.connection), withUsb.notes], [['serial:COM5'], ['Bluetooth is off']]);
  const withBle = await search(radio, noSerial);
  assert.deepEqual([withBle.found.map(f => f.connection), withBle.notes], [[`ble:${ID}`], ['The "serialport" package is not installed']]);
  assert.equal((await search(radio, usb)).notes, undefined);
  // Nothing could be searched at all: still an error, with every reason.
  await assert.rejects(search(radio, { ...noSerial, ...off }), /"serialport" package is not installed Bluetooth is off/);
  await assert.rejects(findAdapters(noSerial), /"serialport" package is not installed/);
});

test('a search with many adapters that do not respond ends well before a client gives up', async t => {
  const pass = clock(t);
  const names = ['OBD A', 'OBD B', 'OBD C', 'OBD D'];
  const radio = central(names.map((name, i) => device({ id: `00000000000${i}`, name, hang: true })));
  const seconds = async options => {
    let took;
    const started = Date.now();
    const result = findAdapters({
      list: async () => [], ble: true,
      scanBle: () => scanBleDevices({ load: async () => radio }),
      openBle: id => new BleTransport(id, { ...BLE_PROBE, load: async () => radio }),
      ...options,
    }).finally(() => { took = Date.now() - started; });
    await pass(70000);
    assert.ok(took < 50000, `${took} ms`);
    return { took, ...(await result) };
  };
  const all = await seconds({});
  assert.deepEqual(all.checked.map(c => c.description), names.slice(0, 3));
  assert.ok(all.checked.every(c => c.status === 'error' && /Timed out/.test(c.detail)));
  assert.deepEqual(all.skipped.map(s => s.description), ['OBD D (not checked, the search took too long)']);
  // A silent USB port before that takes its own time.
  const silent = { open: async () => {}, close: async () => {}, sendRaw: (_, ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout waiting for adapter response')), ms)) };
  const usb = await seconds({ list: async () => [{ connection: 'serial:COM5', path: 'COM5', description: null, manufacturer: null, usb_serial_chip: 'FTDI' }], open: () => silent });
  assert.deepEqual(usb.checked.map(c => c.status), ['no_answer', 'error', 'error']);
});
