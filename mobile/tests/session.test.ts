import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { PhoneSession, READ_STAGES } from '../src/core/session';
import { DemoTransport, isPrivateIPv4, RestrictedTransport, WifiTransport, type SocketLike } from '../src/core/transport';
import type { Transport } from '../src/core/vendor/transport';

test('the phone and server share exactly the same ELM, DTC and code-format modules', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const name of ['elm327.ts', 'dtc.ts', 'dtc-info.ts']) {
    assert.equal(await readFile(resolve(here, '../../src', name), 'utf8'),
      await readFile(resolve(here, '../src/core/vendor', name), 'utf8'));
  }
});

test('sample read shows fictional recorded and current values and never requests VIN or clears codes', async () => {
  const mock = new DemoTransport();
  const commands: string[] = [];
  const traced: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => { commands.push(command); return mock.sendRaw(command); },
  };
  const session = new PhoneSession(traced, true);
  await session.connect();
  const result = await session.read();
  assert.equal(result.simulated, true);
  assert.equal(result.milOn, true);
  assert.deepEqual(result.stored, ['P0420']);
  assert.deepEqual(result.pending, []);
  assert.equal(result.rpm, 748);
  assert.equal(result.coolant, 89);
  assert.equal(result.freezeStored, true);
  assert.equal(result.freezeCode, 'P0420');
  assert.equal(result.freezeRpm, 2210);
  assert.equal(result.freezeCoolant, 88);
  assert.equal(result.freezeSpeed, 62);
  assert.equal(result.freezeLoad, (0x73 * 100) / 255);
  assert.equal(result.freezeIntakeTemp, 34);
  assert.equal(result.freezeTrimShort, 2.34375);
  assert.equal(result.freezeTrimLong, 4.6875);
  for (const command of ['020D00', '020400', '020F00', '020600', '020700']) assert(commands.includes(command), command);
  assert.deepEqual(result.monitors?.incomplete, ['evaporative_system']);
  assert.equal(result.monitors?.supported.length, 8);
  assert.deepEqual(result.permanent, ['P0420']);
  assert.equal(result.warmupsSinceClear, 18);
  assert.equal(result.distanceSinceClear, 350);
  assert.equal(result.distanceWithMil, 128);
  assert.equal(result.vehicleSpeed, 0);
  assert.equal(result.intakeTemp, 30);
  assert.equal(result.fuelTrimShort, 0.78125);
  assert.equal(result.fuelTrimLong, 3.125);
  assert.equal(result.moduleVoltage, 14.1);
  assert.equal(result.engineLoad, (0x40 * 100) / 255);
  assert.equal(result.throttle, (0x26 * 100) / 255);
  assert.equal(result.fuelLevel, (0x9e * 100) / 255);
  assert.equal(result.ambientTemp, 18);
  assert.equal(result.oilTemp, 85);
  assert.equal(result.runTime, 366);
  assert.equal(result.intakePressure, 35);
  assert.equal(result.timingAdvance, 12);
  assert.equal(result.airFlow, 3.2);
  assert.deepEqual(result.notOffered, []);
  assert.equal(result.incomplete, false);
  assert(!commands.includes('04'));
  assert(!commands.includes('0902'));
  await session.close();
});

test('unavailable or contradictory code responses never become a clean result', async () => {
  const mock = new DemoTransport();
  const transport: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => command === '03' || command === '07' ? Promise.resolve('NO DATA') : mock.sendRaw(command),
  };
  const session = new PhoneSession(transport, false);
  await session.connect();
  const result = await session.read();
  assert.equal(result.reportedCount, 1);
  assert.equal(result.stored, null);
  assert.equal(result.pending, null);
  assert.equal(result.incomplete, true);
  assert.equal(result.simulated, false);
  await session.close();
});

test('the cleared sample has no stored code or freeze frame but keeps the permanent code and unfinished monitors', async () => {
  const session = new PhoneSession(new DemoTransport('cleared'), true);
  await session.connect();
  const result = await session.read();
  assert.equal(result.milOn, false);
  assert.deepEqual(result.stored, []);
  assert.deepEqual(result.pending, []);
  assert.equal(result.freezeStored, false);
  assert.equal(result.freezeCode, null);
  assert.equal(result.freezeRpm, null);
  assert.equal(result.freezeSpeed, null);
  assert.equal(result.freezeLoad, null);
  assert.deepEqual(result.permanent, ['P0420']);
  assert.deepEqual(result.monitors?.incomplete, ['catalyst', 'evaporative_system', 'oxygen_sensor']);
  assert.equal(result.warmupsSinceClear, 1);
  assert.equal(result.distanceSinceClear, 12);
  assert.equal(result.distanceWithMil, 0);
  assert.equal(result.incomplete, false);
  await session.close();
});

test('a reading reports every stage once, in order, including the stages it skips', async () => {
  for (const scenario of ['warning', 'cleared'] as const) {
    const session = new PhoneSession(new DemoTransport(scenario), true);
    await session.connect();
    const seen: number[] = [];
    await session.read((done, total) => { assert.equal(total, READ_STAGES); seen.push(done); });
    assert.deepEqual(seen, Array.from({ length: READ_STAGES }, (_, index) => index + 1));
    await session.read();
    await session.close();
  }
});

test('freeze frame values the vehicle did not record stay unknown without hiding the rest', async () => {
  const mock = new DemoTransport();
  const transport: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => /^02(0D|04|0F|06|07)00$/.test(command) ? Promise.resolve('NO DATA') : mock.sendRaw(command),
  };
  const session = new PhoneSession(transport, false);
  await session.connect();
  const result = await session.read();
  assert.equal(result.freezeCode, 'P0420');
  assert.equal(result.freezeRpm, 2210);
  assert.equal(result.freezeSpeed, null);
  assert.equal(result.freezeLoad, null);
  assert.equal(result.freezeIntakeTemp, null);
  assert.equal(result.freezeTrimShort, null);
  assert.equal(result.freezeTrimLong, null);
  assert.equal(result.incomplete, false);
  await session.close();
});

test('freeze frame values are not requested when no freeze frame is stored or it did not answer', async () => {
  for (const scenario of ['cleared', 'unanswered'] as const) {
    const mock = new DemoTransport(scenario === 'cleared' ? 'cleared' : 'warning');
    const commands: string[] = [];
    const transport: Transport = {
      open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
      sendRaw: command => {
        commands.push(command);
        return scenario === 'unanswered' && command === '020200' ? Promise.resolve('NO DATA') : mock.sendRaw(command);
      },
    };
    const session = new PhoneSession(transport, false);
    await session.connect();
    const result = await session.read();
    assert.equal(result.freezeSpeed, null);
    assert.equal(result.freezeLoad, null);
    assert.equal(result.freezeIntakeTemp, null);
    assert.equal(result.freezeTrimShort, null);
    assert.equal(result.freezeTrimLong, null);
    assert.deepEqual(commands.filter(command => /^02/.test(command)), ['020200']);
    await session.close();
  }
});

test('an unanswered freeze frame is unknown, not "none stored"', async () => {
  const mock = new DemoTransport();
  const transport: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => command === '020200' ? Promise.resolve('NO DATA') : mock.sendRaw(command),
  };
  const session = new PhoneSession(transport, false);
  await session.connect();
  const result = await session.read();
  assert.equal(result.freezeStored, null);
  assert.equal(result.freezeCode, null);
  assert.equal(result.incomplete, true);
  await session.close();
});

test('history readings a vehicle does not offer stay unknown without hiding the rest', async () => {
  const mock = new DemoTransport();
  const transport: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => ['0A', '0121', '0130', '0131'].includes(command) ? Promise.resolve('NO DATA') : mock.sendRaw(command),
  };
  const session = new PhoneSession(transport, false);
  await session.connect();
  const result = await session.read();
  assert.equal(result.permanent, null);
  assert.equal(result.warmupsSinceClear, null);
  assert.equal(result.distanceSinceClear, null);
  assert.equal(result.distanceWithMil, null);
  assert.deepEqual(result.stored, ['P0420']);
  assert.equal(result.incomplete, false);
  await session.close();
});

test('readings the vehicle says it does not have are not requested and are named as not offered', async () => {
  // The first reply advertises PIDs 01, 05 and 0C and no range beyond PID 20;
  // the second advertises PID 30 only, and no range beyond PID 40.
  const live = ['010D', '010F', '0106', '0107'];
  const cases: [Record<string, string>, string[], string[]][] = [
    [{ '0100': '41 00 88 10 00 00' }, ['warmupsSinceClear', 'distanceSinceClear', 'distanceWithMil',
      'vehicleSpeed', 'intakeTemp', 'fuelTrimShort', 'fuelTrimLong', 'moduleVoltage',
      'engineLoad', 'throttle', 'fuelLevel', 'ambientTemp', 'oilTemp', 'runTime',
      'intakePressure', 'timingAdvance', 'airFlow'], []],
    [{ '0120': '41 20 00 01 00 00' }, ['distanceSinceClear', 'distanceWithMil', 'moduleVoltage', 'fuelLevel', 'ambientTemp', 'oilTemp'],
      ['0130', ...live, '0104', '0111', '011F', '010B', '010E', '0110']],
  ];
  for (const [replies, skipped, sent] of cases) {
    const mock = new DemoTransport();
    const commands: string[] = [];
    const transport: Transport = {
      open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
      sendRaw: command => { commands.push(command); return Promise.resolve(replies[command] ?? mock.sendRaw(command)); },
    };
    const session = new PhoneSession(transport, false);
    await session.connect();
    const result = await session.read();
    assert.deepEqual(result.notOffered, skipped);
    assert.deepEqual(commands.filter(command => ['0121', '0130', '0131', ...live, '0142', '0140', '0104', '0111', '012F', '0146', '015C', '011F', '010B', '010E', '0110'].includes(command)), sent);
    assert.deepEqual(result.permanent, ['P0420']);
    assert.equal(result.incomplete, false);
    await session.close();
  }
});

test('when the vehicle does not state its support, every history reading is still tried', async () => {
  // No answer, a short bitmap, answers from two control modules, and a failed second range.
  const cases: Record<string, string>[] = [{ '0100': 'NO DATA' }, { '0100': '41 00 88 10' },
    { '0100': '41 00 88 10 00 01\r41 00 80 00 00 00' }, { '0120': 'NO DATA' }];
  for (const replies of cases) {
    const mock = new DemoTransport();
    const commands: string[] = [];
    const transport: Transport = {
      open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
      sendRaw: command => { commands.push(command); return Promise.resolve(replies[command] ?? mock.sendRaw(command)); },
    };
    const session = new PhoneSession(transport, false);
    await session.connect();
    const result = await session.read();
    assert.deepEqual(result.notOffered, []);
    assert.equal(result.warmupsSinceClear, 18);
    assert.equal(result.distanceWithMil, 128);
    assert.deepEqual(commands.filter(command => ['0121', '0130', '0131'].includes(command)), ['0130', '0131', '0121']);
    assert.equal(result.incomplete, false);
    await session.close();
  }
});

test('a permanent-code answer without any code bytes is unknown, and an explicit zero count is an empty list', async () => {
  for (const [reply, expected] of [['4A', null], ['4A 00', []]] as const) {
    const mock = new DemoTransport();
    const transport: Transport = {
      open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
      sendRaw: command => command === '0A' ? Promise.resolve(reply) : mock.sendRaw(command),
    };
    const session = new PhoneSession(transport, false);
    await session.connect();
    assert.deepEqual((await session.read()).permanent, expected);
    await session.close();
  }
});

test('a missing status response leaves the self-checks unknown', async () => {
  const mock = new DemoTransport();
  const transport: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => command === '0101' ? Promise.resolve('NO DATA') : mock.sendRaw(command),
  };
  const session = new PhoneSession(transport, false);
  await session.connect();
  const result = await session.read();
  assert.equal(result.monitors, null);
  assert.equal(result.milOn, null);
  assert.equal(result.incomplete, true);
  await session.close();
});

test('a bare positive code response is unknown rather than an empty list', async () => {
  const mock = new DemoTransport();
  const transport: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => command === '03' ? Promise.resolve('43') : mock.sendRaw(command),
  };
  const session = new PhoneSession(transport, false);
  await session.connect();
  const result = await session.read();
  assert.equal(result.stored, null);
  assert.equal(result.incomplete, true);
  await session.close();
});

test('the transport blocks clearing, VIN and arbitrary commands even when directly invoked', async () => {
  const commands: string[] = [];
  const restricted = new RestrictedTransport({
    open: async () => {}, close: async () => {}, describe: () => 'test',
    sendRaw: async command => { commands.push(command); return 'OK'; },
  });
  await restricted.open();
  for (const command of ['04', '0902', 'ATSH7E0', '03\r04', 'ATI ']) {
    await assert.rejects(restricted.sendRaw(command));
  }
  assert.deepEqual(commands, []);
  await restricted.close();
  await assert.rejects(restricted.sendRaw('03'));
});

class FakeSocket extends EventEmitter {
  writes: string[] = [];
  destroyed = false;
  respond = true;
  write(data: string) {
    this.writes.push(data);
    if (this.respond) setTimeout(() => {
      const response = data === '0101\r' ? '41 01 81 07 E5 04\r>' : '43 01 04 20\r>';
      this.emit('data', response.slice(0, 4));
      setTimeout(() => this.emit('data', response.slice(4)), 1);
    }, 1);
    return true;
  }
  destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('close'); } }
}

test('Wi-Fi transport serializes requests and reassembles fragmented replies', async () => {
  const socket = new FakeSocket();
  let receivedOptions: { interface?: string } | undefined;
  const transport = new WifiTransport('192.168.0.10', 35000, options => {
    receivedOptions = options;
    setTimeout(() => socket.emit('connect'), 1);
    return socket as unknown as SocketLike;
  }, true);
  await transport.open();
  const [status, codes] = await Promise.all([transport.sendRaw('0101'), transport.sendRaw('03')]);
  assert.equal(status, '41 01 81 07 E5 04\r');
  assert.equal(codes, '43 01 04 20\r');
  assert.deepEqual(socket.writes, ['0101\r', '03\r']);
  assert.equal(receivedOptions?.interface, 'wifi');
  await assert.rejects(transport.sendRaw('04'));
  await transport.close();
});

test('after a timeout, late replies cannot be attributed to another command', async () => {
  const socket = new FakeSocket();
  socket.respond = false;
  const transport = new WifiTransport('192.168.0.10', 35000, () => {
    setTimeout(() => socket.emit('connect'), 1);
    return socket as unknown as SocketLike;
  }, false);
  await transport.open();
  await assert.rejects(transport.sendRaw('0101', 15), /timed out/);
  socket.emit('data', '41 01 00 00 00 00\r>');
  await assert.rejects(transport.sendRaw('03', 15));
  assert.deepEqual(socket.writes, ['0101\r']);
  await transport.close();
});

test('cancelling while connecting rejects the opening operation', async () => {
  const socket = new FakeSocket();
  const transport = new WifiTransport('192.168.0.10', 35000, () => socket as unknown as SocketLike, false);
  const opening = transport.open();
  await transport.close();
  await assert.rejects(opening, /closed/i);
  assert.equal(socket.destroyed, true);
});

test('only local adapter IPv4 addresses and valid ports are accepted', async () => {
  for (const host of ['192.168.0.10', '10.0.0.1', '172.16.4.1', '169.254.1.2']) assert(isPrivateIPv4(host));
  for (const host of ['8.8.8.8', '127.0.0.1', '172.32.0.1', '192.168.001.1', 'example.com', '10.0.0.999']) assert(!isPrivateIPv4(host));
  let called = false;
  const factory = () => { called = true; return new FakeSocket() as unknown as SocketLike; };
  await assert.rejects(new WifiTransport('8.8.8.8', 35000, factory, false).open());
  await assert.rejects(new WifiTransport('192.168.0.10', 0, factory, false).open());
  assert.equal(called, false);
});
