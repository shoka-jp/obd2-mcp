import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { findAdapters } from '../dist/discover.js';
import { Elm327 } from '../dist/elm327.js';
import { SerialTransport, TcpTransport } from '../dist/transport.js';

// Simulated adapters only: this does not show that a real one works.
const NAME = 'ELM327 v1.5';
const SETUP = ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0'];
const idle = () => new Promise(resolve => setImmediate(resolve));

/**
 * An adapter behind the real transports, on a fake clock. For every connection:
 * - resets: what becomes of each ATZ: after how many ms the adapter prints its name, or null when ATZ is lost
 * - input: what becomes of other commands that come during a reset: they are 'lost' or 'kept' until it is over, or
 *   'cut': the first characters of what comes stay in the input and spoil the next command
 * - leftovers: what it still has to say from an earlier session, as [ms after opening, text]
 * - answers: to other commands; null for none, and OK if not given
 */
function simulate(t, { resets = [], input = 'lost', leftovers = [], answers = {}, name = NAME } = {}) {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const log = [];
  const connect = (print, lost = resets) => {
    let count = 0;
    let busyUntil = 0;
    let spoiled = false;
    for (const [ms, text] of leftovers) setTimeout(() => print(text), ms);
    return data => {
      const command = data.slice(0, -1);
      log.push([clock, command]);
      const busy = clock < busyUntil;
      const ms = command === 'ATZ' ? lost[count++] ?? null : null;
      if (ms !== null) {
        busyUntil = Math.max(busyUntil, clock + ms);
        setTimeout(() => print(`\r\r${name}\r\r>`), ms);
      } else if (busy && input !== 'kept') {
        spoiled ||= input === 'cut';
      } else if (command !== 'ATZ') {
        const answer = spoiled ? '?\r' : command in answers ? answers[command] : 'OK\r';
        spoiled = false;
        if (answer !== null) setTimeout(() => print(`${answer}\r>`), busyUntil - clock + 1);
      }
    };
  };
  const sockets = [];
  t.mock.method(net, 'createConnection', () => {
    const socket = Object.assign(new EventEmitter(), { setEncoding() {}, destroy() { log.push([clock, 'closed']); } });
    socket.write = connect(text => socket.emit('data', text));
    sockets.push(socket);
    queueMicrotask(() => socket.emit('connect'));
    return socket;
  });
  return {
    connect,
    log,
    sockets,
    sent: () => log.map(([, command]) => command),
    /** Let time pass until the promise settles. */
    async run(promise) {
      const begun = clock;
      let outcome;
      promise.then(value => { outcome = { value }; }, error => { outcome = { error: error.message }; });
      for (await idle(); !outcome; await idle()) {
        assert.ok(clock - begun < 100000, 'it never ends');
        clock += 50;
        t.mock.timers.tick(50);
      }
      return { ...outcome, seconds: (clock - begun) / 1000 };
    },
  };
}

const wifi = () => new TcpTransport('192.168.0.10', 35000);
const CAR = { ATRV: '12.4V\r', '0100': '41 00 BE 3E B8 11\r', '04': null };

/** The commands of a start in which ATZ was sent `count` times. */
const start = count => [...Array(count).fill('ATZ'), 'ATRV', ...SETUP];

test('ATZ is sent again when it is lost, and answers stay with their command, however late they come', async t => {
  for (const [label, resets, count, limit, input] of [
    ['the first is lost', [null, 800], 2, 8],
    ['two are lost', [null, null, 800], 3, 12],
    ['answered late, but before a second one is sent', [3500], 1, 4.5],
    ['answered after the second was sent, which is answered as well', [5000, 2000], 2, 6.5],
    ['answered in the moment the second is sent, which is answered as well', [3950, 1700], 2, 8.5],
    ['answered just after the second was sent, which is answered as well', [4000, 1700], 2, 6.5],
    ['answered after the second was sent, which is lost', [5000, null], 2, 8],
    ['answered after the second was sent, which is cut', [5000, null], 2, 8, 'cut'],
    ['answered at the same moment as the second', [5000, 1050], 2, 6],
    ['all three are answered after the third was sent', [9000, 6000, 3500], 3, 12],
    ['every reset takes 5 seconds, and commands wait until it is over', [5000, 6100], 2, 11, 'kept'],
  ]) {
    await t.test(label, async t => {
      const adapter = simulate(t, { resets, input, answers: CAR });
      const elm = new Elm327(wifi());
      const { value, seconds } = await adapter.run(elm.init());
      assert.equal(value, 'ELM327 v1.5');
      assert.ok(seconds <= limit, `${seconds} s`);
      assert.deepEqual(adapter.sent(), start(count));
      adapter.sockets[0].emit('data', 'LV RESET\r\r>'); // unasked, between two requests
      assert.deepEqual((await adapter.run(elm.obd('0100', '4100'))).value, [0xbe, 0x3e, 0xb8, 0x11]);
      // No other command is repeated, above all not the one that clears codes.
      assert.match((await adapter.run(elm.obd('04', '44'))).error, /^Timeout waiting for adapter response to "04"/);
      assert.deepEqual(adapter.sent().slice(start(count).length), ['0100', 'ATH1', '04', 'closed']);
    });
  }
});

test('an adapter that was still looking for the car gets its second ATZ on time: only requests to the car wait for a search', async t => {
  const adapter = simulate(t, { resets: [null, 800], leftovers: [[260, 'SEARCHING...']], answers: CAR });
  const { value, seconds } = await adapter.run(new Elm327(wifi()).init());
  assert.equal(value, NAME);
  assert.ok(seconds <= 8, `${seconds} s`); // as when the first is lost without a search
  assert.deepEqual(adapter.sent(), start(2));
});

test('what an adapter still had to say from an earlier session is not taken for an answer', async t => {
  const data = '41 0C 1A F8\r\r>';
  for (const [label, name, leftovers, resets = [800], input, answers] of [
    ['data', NAME, [[10, data]]],
    ['data that comes later', 'OBDLink MX', [[400, data]]],
    ['several answers at once', 'STN1110 v4.0.1', [[400, `ATE0\rOK\r\r>${data}>NO DATA\r\r>`]]],
    ['a voltage and a search', 'vLinker MC', [[400, 'ATRV\r12.4V\r\r>'], [500, 'SEARCHING...4100BE3EB811\r\r>']]],
    ['a bus initialization', 'ELM 327 v2.1', [[400, 'BUS INIT: OK4100BE3EB811\r\r>']]],
    ['data and its name, printed again', NAME, [[10, data], [150, `${NAME}\r\r>`]]],
    ['its name, because it was still busy with an earlier reset and keeps the new ATZ for later', NAME, [[600, `${NAME}\r\r>`]], [1150], 'kept'],
    ['the beginning of its name', NAME, [[10, 'ELM327 v']]],
    ['its input still held a whole command, so two answers come at once', NAME, [], [800], 'lost', { ATRV: '?\r\r>12.4V\r' }],
    ['it was still busy with a request, so ATZ only interrupted that', NAME, [[260, 'STOPPED\r\r>'], [270, '?\r\r>']], [null, 800]],
  ]) {
    await t.test(label, async t => {
      const adapter = simulate(t, { name, resets, input, leftovers, answers: { ...CAR, ...answers } });
      const elm = new Elm327(wifi());
      const { value, seconds } = await adapter.run(elm.init());
      assert.equal(value, name);
      assert.ok(seconds <= (resets.length > 1 ? 4 : 2), `${seconds} s`);
      assert.deepEqual(adapter.sent(), start(resets.length));
      assert.deepEqual((await adapter.run(elm.obd('0100', '4100'))).value, [0xbe, 0x3e, 0xb8, 0x11]);
    });
  }
});

test('an adapter that never answers is given up after 12 seconds, as before; the next start is a normal one', async t => {
  const resets = [];
  const adapter = simulate(t, { resets, leftovers: [[400, '41 0C 1A F8\r\r>']] });
  const elm = new Elm327(wifi());
  const { error, seconds } = await adapter.run(elm.init());
  assert.equal(error, 'Timeout waiting for adapter response to "ATZ" (12000 ms)');
  assert.ok(seconds >= 11.9 && seconds <= 12.1, `${seconds} s`);
  assert.deepEqual(adapter.sent(), ['ATZ', 'ATZ', 'ATZ', 'closed']);
  resets.push(800);
  assert.equal((await adapter.run(elm.reconnect())).value, NAME);
  assert.deepEqual(adapter.sent().slice(4), start(1));
});

test('an adapter that connected before still does, whatever it prints', async t => {
  for (const [label, name, answers, limit] of [
    ['a name nobody has heard of', 'OBDII', {}, 1.5],
    ['another one', 'Carista', {}, 1.5],
    ['only OK', 'OK', {}, 3.5],
    ['only a prompt', '', {}, 3.5],
    ['ATRV is unknown', NAME, { ATRV: '?\r' }, 1.5],
    ['ATRV is never answered', NAME, { ATRV: null }, 9.5],
  ]) {
    await t.test(label, async t => {
      const adapter = simulate(t, { resets: [800], name, answers: { ...CAR, ...answers } });
      const elm = new Elm327(wifi());
      const { value, seconds } = await adapter.run(elm.init());
      assert.equal(value, name);
      assert.ok(seconds <= limit, `${seconds} s`);
      assert.deepEqual(adapter.sent(), start(1));
      assert.deepEqual((await adapter.run(elm.obd('0100', '4100'))).value, [0xbe, 0x3e, 0xb8, 0x11]);
    });
  }
});

test('when the link is lost during the start, that is reported at once and nothing more is sent', async t => {
  // The last one: just when the answer has arrived.
  for (const [ms, resets] of [[100, [800]], [5000, [null, null]], [6000, [null, 800]], [5040, [null, 820]]]) {
    await t.test(`after ${ms} ms`, async t => {
      const adapter = simulate(t, { resets });
      const starting = new Elm327(wifi()).init();
      setTimeout(() => adapter.sockets[0].emit('close'), ms);
      const { error, seconds } = await adapter.run(starting);
      assert.equal(error, 'TCP adapter connection closed');
      assert.ok(seconds <= ms / 1000 + 0.1, `${seconds} s`);
      assert.deepEqual(adapter.sent(), [...(ms > 250 ? ['ATZ', 'ATZ'] : []), 'closed']);
    });
  }
});

/** find_adapter on simulated serial ports; `resets` can depend on the speed. */
function search(adapter, ports, resets = () => undefined) {
  const opened = [];
  const load = async () => ({
    SerialPort: class extends EventEmitter {
      constructor({ path, baudRate }, callback) {
        super();
        opened.push(`${path}@${baudRate}`);
        this.write = adapter.connect(text => this.emit('data', text), resets(baudRate));
        queueMicrotask(() => callback(null));
      }
      setEncoding() {}
      close(callback) { adapter.log.push([performance.now(), 'closed']); callback(null); }
    },
  });
  const list = async () => ports.map(port => ({ connection: `serial:${port.path}`, description: null, manufacturer: null, usb_serial_chip: null, ...port }));
  return { opened, result: adapter.run(findAdapters({ list, open: (path, baud) => new SerialTransport(path, baud, load) })) };
}
const BLUETOOTH = { path: 'COM7', description: 'Standard Serial over Bluetooth link (COM7)' };
const usb = path => ({ path, usb_serial_chip: 'CH340/CH341' });

test('find_adapter finds an adapter that loses the first ATZ or has leftovers, and gives a silent one no more time than before', async t => {
  for (const [label, options, status, sent, limit] of [
    ['the first is lost', { resets: [null, 800] }, 'elm327_found', ['ATZ', 'ATZ'], 5],
    ['data from an earlier session', { resets: [800], leftovers: [[400, '41 0C 1A F8\r\r>']] }, 'elm327_found', ['ATZ'], 1.2],
    ['nothing answers', {}, 'no_answer', ['ATZ', 'ATZ'], 4.1],
    ['an adapter under another name', { resets: [800], name: 'OBDII v1.5' }, 'elm327_like', ['ATZ'], 1.2],
    ['another kind of device', { resets: [100], name: '1) Start\r\n2) Stop' }, 'not_elm327', ['ATZ'], 1.2],
  ]) {
    await t.test(label, async t => {
      const adapter = simulate(t, options);
      const { value, seconds } = await search(adapter, [BLUETOOTH]).result;
      assert.deepEqual(value.checked.map(c => c.status), [status]);
      assert.deepEqual(adapter.sent(), [...sent, 'closed']);
      assert.ok(seconds <= limit, `${seconds} s`);
    });
  }
});

test('find_adapter closes the port only after a late answer, so that the next connection does not get it', async t => {
  const adapter = simulate(t, { resets: [2500, 1500] });
  const { value } = await search(adapter, [BLUETOOTH]).result;
  assert.deepEqual(value.found.map(f => f.adapter), ['ELM327 v1.5']);
  assert.deepEqual(adapter.sent(), ['ATZ', 'ATZ', 'closed']);
  const [first, second, closed] = adapter.log.map(([ms]) => ms);
  assert.ok(second < first + 2500 && closed >= second + 1500, adapter.log.join(' '));
});

test('find_adapter finds a USB adapter whose input still holds what it heard at a wrong speed', async t => {
  const adapter = simulate(t, { leftovers: [[260, '?\r\r>']] });
  const { opened, result } = search(adapter, [usb('COM5')], baud => (baud === 115200 ? [null, 800] : []));
  const { value } = await result;
  assert.deepEqual(value.found.map(f => [f.connection, f.baud]), [['serial:COM5', 115200]]);
  assert.deepEqual(opened, ['COM5@38400', 'COM5@115200']);
});

test('find_adapter with many silent ports ends well before a client gives up, and names those it had no time for', async t => {
  const adapter = simulate(t);
  const { opened, result } = search(adapter, Array.from({ length: 6 }, (_, i) => usb(`COM${i + 1}`)));
  const { value, seconds } = await result;
  assert.ok(seconds < 45, `${seconds} s`);
  assert.deepEqual(value.checked.map(c => [c.connection, c.status]), ['COM1', 'COM2', 'COM3'].map(path => [`serial:${path}`, 'no_answer']));
  assert.deepEqual(value.skipped, ['COM4', 'COM5', 'COM6'].map(path => ({ connection: `serial:${path}`, description: `${path} (not checked, the search took too long)` })));
  assert.equal(opened.length, 9);
});
