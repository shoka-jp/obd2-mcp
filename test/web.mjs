// The adapter as a page in a browser reaches it, with made-up devices as strict as the browser. Real ones have not been tried.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bleRequest, MOCK_SCENARIOS, MockTransport, probeSerial, readCar, renderReport, WebBluetoothTransport, WebSerialTransport } from '../dist/browser.js';
import { carWith, ENGINE, GEARBOX, says } from './car-fakes.mjs';
import { FakeBluetoothDevice, FakeSerialPort } from './web-fakes.mjs';

const answers = car => command => car.sendRaw(command);
const simulated = scenario => answers(new MockTransport(scenario));
const CARS = {
  ...Object.fromEntries(MOCK_SCENARIOS.map(scenario => [scenario, () => new MockTransport(scenario)])),
  'engine and gearbox': () => carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0301', 'P0171'], permanent: ['P0301'] }) }, '7E9': { ...GEARBOX, ...says({ pending: ['P0741'], permanent: [] }) } }),
  'a gearbox that does not answer everything': () => carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'], permanent: [] }) }, '7E9': { ...GEARBOX, ...says({}), '07': undefined } }),
};
/** A report without the times at which it was read. */
const timeless = report => JSON.parse(JSON.stringify(report, (key, value) => (/_at$/.test(key) ? undefined : value)));
const HARMLESS = /^(?:AT.*|01[0-9A-F]{2}|02[0-9A-F]{2}00|03|07|0A)$/;
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(done => setImmediate(done)); };

test('serial and Bluetooth LE: every car gives the same report as directly, is only read, and the adapter is free again', async t => {
  t.mock.method(Math, 'random', () => 0.5); // the simulated cars idle a little unevenly
  for (const [name, car] of Object.entries(CARS)) {
    const { report: direct } = await readCar(car());
    const port = new FakeSerialPort({ answer: answers(car()), piece: 7 });
    const device = new FakeBluetoothDevice({ answer: answers(car()), withoutResponse: name === 'healthy', layout: name === 'lean' ? ['ffe0', 'ffe1', 'ffe1'] : undefined });
    for (const [kind, transport, adapter] of [['serial', new WebSerialTransport(port), port], ['Bluetooth LE', new WebBluetoothTransport(device), device]]) {
      const parts = [];
      const { report, problem } = await readCar(transport, { progress: number => { parts.push(number); } });
      assert.equal(problem, undefined, `${name}, ${kind}`);
      assert.deepEqual(timeless(report), timeless(direct), `${name}, ${kind}`);
      assert.deepEqual(parts, [1, 2, 3, 4, 5]);
      const other = adapter.sent.filter(command => !HARMLESS.test(command));
      assert.deepEqual(other, [], `${name}, ${kind}: neither clearing nor the number of the car`);
    }
    assert.deepEqual([port.state, port.opened, port.bufferSize], ['closed', [38400], 4096]);
    assert.deepEqual([device.gatt.connected, device.connects, device.longest <= 20], [false, 1, true]);
  }
});

test('the speed of a serial adapter is found, whatever a wrong one sounds like, and only the adapter is asked', async () => {
  for (const wrongSpeed of ['silent', 'framing']) {
    const port = new FakeSerialPort({ answer: simulated('catalyst'), baudRate: 115200, wrongSpeed });
    const tried = [];
    assert.deepEqual(await probeSerial(port, { timeoutMs: 700, tell: rate => tried.push(rate) }), { baudRate: 115200, adapter: 'ELM327 v1.5 (obd2-mcp mock)' }, wrongSpeed);
    assert.deepEqual([tried, port.opened, port.state], [[38400, 115200], [38400, 115200], 'closed']);
    assert.deepEqual([...new Set(port.sent)], ['ATZ']);
  }
  const silent = new FakeSerialPort({ answer: () => null });
  assert.deepEqual(await probeSerial(silent, { timeoutMs: 300 }), { problem: 'silent', detail: 'No answer from this device' });
  assert.deepEqual(silent.opened, [38400, 115200, 9600]);
  // Bluetooth has no speed.
  const bluetooth = new FakeSerialPort({ answer: () => null, info: { bluetoothServiceClassId: '00001101-0000-1000-8000-00805f9b34fb' } });
  assert.equal((await probeSerial(bluetooth, { timeoutMs: 300 })).problem, 'silent');
  assert.deepEqual(bluetooth.opened, [38400]);
  const printer = new FakeSerialPort({ answer: () => 'login: ' });
  assert.deepEqual(await probeSerial(printer, { timeoutMs: 300 }), { problem: 'not_elm327', detail: 'Not an ELM327 adapter: login:' });
  // Another speed does not help here, so the words of the browser come at once.
  const busy = new FakeSerialPort({ answer: simulated('catalyst'), busy: true });
  assert.deepEqual(await probeSerial(busy), { problem: 'error', detail: 'Failed to open serial port' });
  assert.deepEqual(busy.opened, [38400]);
});

test('a first command that is lost, and an adapter that is unplugged in the middle', async () => {
  const lost = new FakeSerialPort({ answer: simulated('catalyst'), dropFirst: 1 });
  assert.ok((await readCar(new WebSerialTransport(lost))).report);
  assert.deepEqual(lost.sent.slice(0, 2), ['ATZ', 'ATZ']);
  for (const [adapter, transport] of [[FakeSerialPort, WebSerialTransport], [FakeBluetoothDevice, WebBluetoothTransport]]) {
    const { report } = await readCar(new transport(new adapter({ answer: simulated('catalyst'), loseAfter: 14 })));
    const text = renderReport(report, 'ja');
    assert.match(text, /^# 車両診断レポート\n\n> \*\*このレポートの5つの部分のうち、[1-4]つしか読めていません/, adapter.name);
    assert.match(text, /記録されたコード：P0420/, 'what was read before stays');
    assert.doesNotMatch(renderReport(report, 'en'), /reconnect|restart|server|tool/, 'whoever reads it has no such thing');
    // While the adapter is being started: no report, but the reason.
    const { problem } = await readCar(new transport(new adapter({ answer: simulated('catalyst'), loseAfter: 2 })));
    assert.match(problem.error, /adapter connection closed: The device has been lost$|adapter (?:connection closed|did not accept the data: The device has been lost)$/, adapter.name);
  }
});

test('why nothing could be read stands beside the error as a code, so that a page need not know our sentences', async () => {
  const fake = (answers, more) => new WebSerialTransport(new FakeSerialPort({ answer: command => answers(command) ?? simulated('catalyst')(command), ...more }));
  const car = text => fake(command => (command.startsWith('AT') ? undefined : text));
  const timeout = { describe: () => 'serial:browser@38400', open: async () => {}, close: async () => {}, sendRaw: async command => { throw new Error(`Timeout waiting for adapter response to "${command}" (12000 ms)`); } };
  const stopped = new AbortController();
  stopped.abort();
  for (const [why, reason, transport, options] of [
    ['another page has the port', 'no_adapter', fake(() => undefined, { busy: true })],
    ['headphones', 'no_adapter', new WebBluetoothTransport(new FakeBluetoothDevice({ answer: simulated('healthy'), layout: null }))],
    ['nothing answers at all', 'no_adapter', timeout],
    ['a router', 'no_adapter', fake(command => (command === 'ATE0' ? 'login:' : undefined))],
    ['an adapter that lacks a command', 'other', fake(command => (command === 'ATSP0' ? '?' : undefined))],
    ['unplugged while it is being started', 'lost', fake(() => undefined, { loseAfter: 3 })],
    ['unplugged at the first question to the car', 'lost', fake(() => undefined, { loseAfter: 8 })],
    ['Bluetooth LE out of reach at the first question to the car', 'lost', new WebBluetoothTransport(new FakeBluetoothDevice({ answer: simulated('healthy'), loseAfter: 8 }))],
    ['the ignition is off', 'silent', car('NO DATA')],
    ['no car on any protocol', 'silent', car('UNABLE TO CONNECT')],
    ['an older car that does not wake up', 'silent', car('BUS INIT: ...ERROR')],
    ['noise instead of an answer', 'other', car('CAN ERROR')],
    ['the user has stopped it', 'stopped', fake(() => undefined), { signal: stopped.signal }],
  ]) {
    const { report, problem } = await readCar(transport, options);
    assert.deepEqual([report, problem.reason], [undefined, reason], `${why}: ${problem.error}`);
    assert.ok(problem.error.length > 10, 'the text is there as before');
  }
});

test('a link that breaks while an answer is awaited is noticed at once, and a long command goes out in pieces', async () => {
  for (const [adapter, Transport, lose] of [[FakeSerialPort, WebSerialTransport, port => port.lose()], [FakeBluetoothDevice, WebBluetoothTransport, device => device.drop()]]) {
    const device = new adapter({ answer: command => (command === '0101' ? null : 'OK') });
    const link = new Transport(device);
    await link.open();
    assert.equal(await link.sendRaw(`AT${'@'.repeat(40)}`), 'OK\r');
    assert.equal(device.sent[0].length, 42);
    if (device.longest) assert.equal(device.longest, 20);
    const waiting = link.sendRaw('0101');
    await new Promise(done => setTimeout(done, 50));
    const started = performance.now();
    lose(device);
    await assert.rejects(waiting, /adapter connection closed/);
    assert.ok(performance.now() - started < 1000, adapter.name);
    await link.close();
  }
});

test('an adapter whose start fails once costs no part of the report', async () => {
  for (const fault of ['open', 'ATZ']) {
    const car = new MockTransport('catalyst');
    let failed = false;
    const once = async work => { if (failed) return work(); failed = true; throw new Error('Serial adapter connection closed'); };
    const { report } = await readCar({
      describe: () => 'serial:browser@38400', close: () => car.close(), open: () => (fault === 'open' ? once(() => car.open()) : car.open()),
      sendRaw: command => (command === fault ? once(() => car.sendRaw(command)) : car.sendRaw(command)),
    });
    assert.ok(failed);
    assert.deepEqual(report.sections.read_dtcs.data.stored_dtcs, ['P0420'], fault);
  }
});

test('"stop" works at once, also while connecting, and nothing is sent afterwards', async () => {
  for (const [make, Transport] of [[more => new FakeSerialPort({ answer: simulated('catalyst'), ...more }), WebSerialTransport], [more => new FakeBluetoothDevice({ answer: simulated('catalyst'), ...more }), WebBluetoothTransport]]) {
    for (const when of ['connecting', 'waiting for an answer']) {
      const stop = new AbortController();
      const adapter = make(when === 'connecting' ? { hangs: true } : { ms: 1, answer: command => (command === '03' ? null : simulated('catalyst')(command)) });
      setTimeout(() => stop.abort(), when === 'connecting' ? 50 : 1500);
      const started = performance.now();
      const parts = [];
      const { report, problem } = await readCar(new Transport(adapter), { signal: stop.signal, progress: number => { parts.push(number); } });
      if (adapter.state && when !== 'connecting') assert.equal(adapter.state, 'closed', 'whoever starts again at once finds the port free');
      assert.deepEqual(parts, when === 'connecting' ? [] : [1], 'no more news after the stop');
      assert.ok(performance.now() - started < 4000, `${Transport.name}, ${when}: ${performance.now() - started}`);
      assert.equal(report, undefined);
      assert.match(problem.error, /^The report was stopped/);
      const sent = adapter.sent.length;
      adapter.let?.();
      await settle();
      assert.equal(adapter.sent.length, sent);
      assert.ok(adapter.state ? adapter.state === 'closed' : !adapter.gatt.connected, `${Transport.name}, ${when}: the adapter is free`);
    }
  }
  const searched = new FakeSerialPort({ answer: () => null });
  const enough = new AbortController();
  setTimeout(() => enough.abort(), 50);
  assert.deepEqual([await probeSerial(searched, { signal: enough.signal }), searched.state], [{ problem: 'error', detail: 'The report was stopped before it began' }, 'closed']);
  const already = new AbortController();
  already.abort();
  const port = new FakeSerialPort({ answer: simulated('catalyst') });
  assert.match((await readCar(new WebSerialTransport(port), { signal: already.signal })).problem.error, /^The report was stopped/);
  assert.deepEqual([(await probeSerial(port, { signal: already.signal })).problem, port.opened], ['error', []]);
});

test('a connection that hangs: news after 5 seconds, an end after 20, and a port that opens after all is not kept', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const port = new FakeSerialPort({ answer: simulated('catalyst'), hangs: true });
  const device = new FakeBluetoothDevice({ answer: simulated('catalyst'), hangs: true });
  for (const [Transport, adapter, args, error] of [
    [WebSerialTransport, port, [38400], /^No connection within 20 seconds$/],
    [WebBluetoothTransport, device, [], /^Could not connect to the Bluetooth LE adapter: No connection within 20 seconds$/],
  ]) {
    let told = 0, outcome;
    new Transport(adapter, ...args, () => told++).open().then(() => { outcome = 'open'; }, err => { outcome = err.message; });
    await settle();
    t.mock.timers.tick(4900);
    await settle();
    assert.deepEqual([told, outcome], [0, undefined]);
    t.mock.timers.tick(200);
    assert.equal(told, 1);
    t.mock.timers.tick(14800);
    await settle();
    assert.equal(outcome, undefined);
    t.mock.timers.tick(200);
    await settle();
    assert.match(outcome, error);
    assert.equal(told, 1, 'once');
  }
  assert.equal(device.connects, 1, 'no second attempt after the time is over');
  assert.equal(port.state, 'opening');
  port.let();
  await settle();
  assert.deepEqual([port.state, port.closed], ['closed', 1]);
  assert.deepEqual([...port.sent, ...device.sent], []);
});

test('the first Bluetooth LE connection may fail once, and what is no adapter gets nothing written', async () => {
  for (const fault of ['fails', 'drops']) {
    const device = new FakeBluetoothDevice({ answer: simulated('healthy'), [fault]: 1 });
    const started = performance.now();
    const { report } = await readCar(new WebBluetoothTransport(device));
    assert.deepEqual([device.connects, report?.sections.read_dtcs.data.stored_dtcs], [2, []], fault);
    assert.ok(performance.now() - started > 900, 'a moment later');
  }
  // "Stop" in the pause between the two attempts.
  const stopped = new FakeBluetoothDevice({ answer: simulated('healthy'), fails: 1 });
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  await readCar(new WebBluetoothTransport(stopped), { signal: stop.signal });
  await new Promise(done => setTimeout(done, 1100));
  assert.deepEqual([stopped.connects, stopped.gatt.connected], [1, false], 'nobody connects after the stop');
  const gone = new FakeBluetoothDevice({ answer: simulated('healthy'), fails: 9 });
  await assert.rejects(new WebBluetoothTransport(gone).open(), /^Error: Could not connect to the Bluetooth LE adapter: Connection attempt failed$/);
  assert.equal(gone.connects, 2);
  for (const layout of [null, ['ffe0', 'ffe4', 'ffe9']]) {
    const headphones = new FakeBluetoothDevice({ answer: simulated('healthy'), layout });
    await assert.rejects(new WebBluetoothTransport(headphones).open(), /No known serial layout on this Bluetooth LE device, so nothing was sent to it/);
    assert.deepEqual([headphones.sent, headphones.longest, headphones.gatt.connected, headphones.connects], [[], 0, false, 1]);
  }
});

test('the dialog of the browser: adapters by service and name, or all devices, always with the services that the page needs', () => {
  const usual = bleRequest();
  assert.ok(usual.filters.some(({ namePrefix }) => 'OBDII'.startsWith(namePrefix)) && usual.filters.some(({ namePrefix }) => 'IOS-Vlink'.startsWith(namePrefix)));
  for (const { services: [uuid] = [] } of usual.filters) if (uuid) assert.match(uuid, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(bleRequest(true), { acceptAllDevices: true, optionalServices: usual.optionalServices });
  // Exactly these: with a wrong one the browser hides the service from the page, and the adapter looks like another device.
  assert.deepEqual(usual.optionalServices, ['000018f0-0000-1000-8000-00805f9b34fb', '0000fff0-0000-1000-8000-00805f9b34fb', '0000ffe0-0000-1000-8000-00805f9b34fb', '6e400001-b5a3-f393-e0a9-e50e24dcca9e']);
});
