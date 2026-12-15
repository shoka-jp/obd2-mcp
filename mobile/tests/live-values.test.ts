import assert from 'node:assert/strict';
import test from 'node:test';
import { PIDS } from '../../src/pids';
import { FREEZE_READINGS, LIVE_READINGS } from '../src/core/liveValues';
import { PhoneSession, READ_STAGES } from '../src/core/session';
import { DemoTransport, isReadOnlyCommand } from '../src/core/transport';
import type { Transport } from '../src/core/vendor/transport';

const SERVER_NAMES = {
  vehicleSpeed: 'vehicle_speed', intakeTemp: 'intake_air_temp', fuelTrimShort: 'stft_b1',
  fuelTrimLong: 'ltft_b1', moduleVoltage: 'module_voltage',
  engineLoad: 'engine_load', throttle: 'throttle', fuelLevel: 'fuel_level', ambientTemp: 'ambient_temp',
  oilTemp: 'oil_temp', runTime: 'run_time',
  intakePressure: 'intake_map', timingAdvance: 'timing_advance', airFlow: 'maf',
} as const;
const request = (pid: number) => `01${pid.toString(16).toUpperCase().padStart(2, '0')}`;

function tracedSession(replies: Record<string, string>, scenario: 'warning' | 'cleared' | 'afterDrive' = 'warning') {
  const mock = new DemoTransport(scenario);
  const commands: string[] = [];
  const transport: Transport = {
    open: () => mock.open(), close: () => mock.close(), describe: () => mock.describe(),
    sendRaw: command => { commands.push(command); return Promise.resolve(replies[command] ?? mock.sendRaw(command)); },
  };
  return { session: new PhoneSession(transport, false), commands };
}

test('the extra current values use the server\'s PID, length and formula for every possible response', () => {
  assert.equal(READ_STAGES, 13 + FREEZE_READINGS.length + LIVE_READINGS.length);
  for (const { name, pid, bytes, decode } of LIVE_READINGS) {
    const server = PIDS.find(def => def.name === SERVER_NAMES[name]);
    assert(server, `${name} has no counterpart in src/pids.ts`);
    assert.equal(parseInt(server.pid, 16), pid);
    assert.equal(server.bytes, bytes);
    for (let a = 0; a < 256; a++) {
      for (const b of bytes === 2 ? [0x00, 0x14, 0x7f, 0xff] : [0]) {
        const response = bytes === 2 ? [a, b] : [a];
        assert.equal(decode(response), server.parse(response), `${name} ${response.join(' ')}`);
      }
    }
    assert(isReadOnlyCommand(request(pid)), `${request(pid)} must be in the allowlist`);
  }
  // Only Mode 01 requests were added; clearing and VIN stay unavailable.
  for (const command of ['04', '0902', '0902 ', '010D1', '0143']) assert(!isReadOnlyCommand(command));
});

test('the extra freeze frame values are Mode 02 requests for a current value\'s PID and nothing else', () => {
  for (const { name, live } of FREEZE_READINGS) {
    const reading = LIVE_READINGS.find(candidate => candidate.name === live);
    assert(reading, `${name} has no current value to take its formula from`);
    const hex = reading.pid.toString(16).toUpperCase().padStart(2, '0');
    assert(isReadOnlyCommand(`02${hex}00`), `02${hex}00 must be in the allowlist`);
  }
  // Frame 00 of the listed values only: no other frame, no other recorded value.
  for (const command of ['020D01', '020D', '021100', '020B00', '020601', '02']) assert(!isReadOnlyCommand(command));
});

test('the three samples show fictional current values, with the learned fuel trim back at zero after the clear', async () => {
  const expected = { warning: [0.78125, 3.125], cleared: [1.5625, 0], afterDrive: [0.78125, 1.5625] } as const;
  for (const scenario of ['warning', 'cleared', 'afterDrive'] as const) {
    const session = new PhoneSession(new DemoTransport(scenario), true);
    await session.connect();
    const result = await session.read();
    assert.equal(result.vehicleSpeed, 0);
    assert.equal(result.intakeTemp, 30);
    assert.deepEqual([result.fuelTrimShort, result.fuelTrimLong], expected[scenario]);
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
    await session.close();
  }
});

test('an extra current value the vehicle lists but does not answer stays unknown without hiding the rest', async () => {
  const { session } = tracedSession({ '010D': 'NO DATA', '0106': '41 06', '0142': '41 42 37', '012F': 'NO DATA', '0146': '41 46' });
  await session.connect();
  const result = await session.read();
  assert.equal(result.vehicleSpeed, null);
  assert.equal(result.fuelTrimShort, null);
  assert.equal(result.moduleVoltage, null);
  assert.equal(result.fuelLevel, null);
  assert.equal(result.ambientTemp, null);
  assert.equal(result.intakeTemp, 30);
  assert.equal(result.throttle, (0x26 * 100) / 255);
  assert.equal(result.fuelTrimLong, 3.125);
  assert.deepEqual(result.notOffered, []);
  assert.deepEqual(result.stored, ['P0420']);
  assert.equal(result.incomplete, false);
  await session.close();
});

test('the module voltage is asked for only when the vehicle lists it or does not say', async () => {
  // Listed; the 41-60 range not listed; that range listed without PID 42; the range request unanswered or malformed.
  const cases: [Record<string, string>, boolean, number | null][] = [
    [{}, true, 14.1],
    [{ '0120': '41 20 80 01 80 00' }, false, null],
    [{ '0140': '41 40 00 00 00 00' }, false, null],
    [{ '0140': 'NO DATA' }, true, 14.1],
    [{ '0140': '41 40 40 00' }, true, 14.1],
  ];
  for (const [replies, asked, voltage] of cases) {
    const { session, commands } = tracedSession(replies);
    await session.connect();
    const result = await session.read();
    assert.equal(commands.includes('0142'), asked, JSON.stringify(replies));
    assert.equal(commands.includes('0140'), !('0120' in replies));
    assert.equal(result.moduleVoltage, voltage);
    assert.equal(result.notOffered.includes('moduleVoltage'), !asked);
    assert.equal(result.incomplete, false);
    await session.close();
  }
});

test('the fuel tank level and outside air temperature are asked for only when the vehicle lists them or does not say', async () => {
  // Listed; PID 2F not listed; the 41-60 range not listed; that range listed without PID 46; the first support request unanswered.
  const cases: [Record<string, string>, boolean, boolean][] = [
    [{}, true, true],
    [{ '0120': '41 20 80 01 80 01' }, false, true],
    [{ '0120': '41 20 80 03 80 00' }, true, false],
    [{ '0140': '41 40 40 00 00 00' }, true, false],
    [{ '0100': 'NO DATA' }, true, true],
  ];
  for (const [replies, fuelAsked, ambientAsked] of cases) {
    const { session, commands } = tracedSession(replies);
    await session.connect();
    const result = await session.read();
    assert.equal(commands.includes('012F'), fuelAsked, JSON.stringify(replies));
    assert.equal(commands.includes('0146'), ambientAsked, JSON.stringify(replies));
    assert.equal(result.fuelLevel, fuelAsked ? (0x9e * 100) / 255 : null);
    assert.equal(result.ambientTemp, ambientAsked ? 18 : null);
    assert.equal(result.notOffered.includes('fuelLevel'), !fuelAsked);
    assert.equal(result.notOffered.includes('ambientTemp'), !ambientAsked);
    assert.deepEqual(result.stored, ['P0420']);
    assert.equal(result.incomplete, false);
    await session.close();
  }
});

test('the engine oil temperature and time since engine start are asked for only when the vehicle lists them or does not say', async () => {
  // Listed; PID 1F not listed; PID 5C not listed; the first support request unanswered; listed but unanswered.
  const cases: [Record<string, string>, boolean, boolean, number | null, number | null][] = [
    [{}, true, true, 366, 85],
    [{ '0100': '41 00 9E 1A 80 01' }, false, true, null, 85],
    [{ '0140': '41 40 44 00 00 00' }, true, false, 366, null],
    [{ '0100': 'NO DATA' }, true, true, 366, 85],
    [{ '011F': '41 1F 01', '015C': 'NO DATA' }, true, true, null, null],
  ];
  for (const [replies, runAsked, oilAsked, runTime, oilTemp] of cases) {
    const { session, commands } = tracedSession(replies);
    await session.connect();
    const result = await session.read();
    assert.equal(commands.includes('011F'), runAsked, JSON.stringify(replies));
    assert.equal(commands.includes('015C'), oilAsked, JSON.stringify(replies));
    assert.equal(result.runTime, runTime);
    assert.equal(result.oilTemp, oilTemp);
    assert.equal(result.notOffered.includes('runTime'), !runAsked);
    assert.equal(result.notOffered.includes('oilTemp'), !oilAsked);
    assert.deepEqual(result.stored, ['P0420']);
    assert.equal(result.incomplete, false);
    await session.close();
  }
});

test('the intake manifold pressure, ignition timing and air flow are asked for only when the vehicle lists them or does not say', async () => {
  // Listed; none of the three listed; PID 0B only; the first support request unanswered; listed but unanswered or too short.
  const cases: [Record<string, string>, boolean[], (number | null)[]][] = [
    [{}, [true, true, true], [35, 12, 3.2]],
    [{ '0100': '41 00 9E 1A 80 03' }, [false, false, false], [null, null, null]],
    [{ '0100': '41 00 9E 3A 80 03' }, [true, false, false], [35, null, null]],
    [{ '0100': 'NO DATA' }, [true, true, true], [35, 12, 3.2]],
    [{ '010B': 'NO DATA', '010E': '41 0E 6C', '0110': '41 10 01' }, [true, true, true], [null, -10, null]],
  ];
  for (const [replies, asked, values] of cases) {
    const { session, commands } = tracedSession(replies);
    await session.connect();
    const result = await session.read();
    assert.deepEqual(['010B', '010E', '0110'].map(command => commands.includes(command)), asked, JSON.stringify(replies));
    assert.deepEqual([result.intakePressure, result.timingAdvance, result.airFlow], values, JSON.stringify(replies));
    assert.deepEqual((['intakePressure', 'timingAdvance', 'airFlow'] as const).map(name => result.notOffered.includes(name)), asked.map(yes => !yes));
    assert.deepEqual(result.stored, ['P0420']);
    assert.equal(result.incomplete, false);
    await session.close();
  }
});
