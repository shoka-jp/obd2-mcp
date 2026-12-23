import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSensor, PID_BY_CODE, PIDS } from '../dist/pids.js';

const hexBytes = (hex) => hex.trim().split(/\s+/).map((b) => parseInt(b, 16));

test('parse converts explicit Mode 01 byte fixtures accurately', () => {
  const cases = [
    ['0C', 'rpm', '1A F8', 1726],
    ['05', 'coolant_temp', '7B', 83],
    ['06', 'stft_b1', '80', 0],
    ['0E', 'timing_advance', '80', 0],
    ['10', 'maf', '01 F4', 5],
    ['42', 'module_voltage', '30 D4', 12.5],
    ['3C', 'catalyst_temp_b1s1', '11 94', 410],
    ['3D', 'catalyst_temp_b2s1', '11 94', 410],
    ['3E', 'catalyst_temp_b1s2', '00 00', -40],
    ['3F', 'catalyst_temp_b2s2', 'FF FF', 6513.5],
    ['14', 'o2_b1s1_voltage', '5A FF', 0.45],
    ['05', 'coolant_temp', '00', -40],
    ['06', 'stft_b1', '00', -100],
    ['04', 'engine_load', 'FF', 100],
    ['15', 'o2_b1s2_voltage', '5A FF', 0.45],
    ['1F', 'run_time', '02 80', 640],
    ['21', 'distance_with_mil', '00 80', 128],
    ['30', 'warmups_since_clear', '12', 18],
    ['31', 'distance_since_clear', '01 5E', 350],
    ['0A', 'fuel_pressure', '64', 300],
    ['23', 'fuel_rail_pressure', '01 F4', 5000],
    ['2C', 'commanded_egr', 'FF', 100],
    ['2E', 'evap_purge', '00', 0],
    ['32', 'evap_vapor_pressure', '00 00', 0],
    ['32', 'evap_vapor_pressure', '01 90', 100],
    ['32', 'evap_vapor_pressure', 'FF FF', -0.25],
    ['32', 'evap_vapor_pressure', '80 00', -8192],
    ['32', 'evap_vapor_pressure', '7F FF', 8191.75],
    ['43', 'absolute_load', '00 FF', 100],
    ['44', 'commanded_lambda', '80 00', 1],
    ['45', 'relative_throttle', 'FF', 100],
    ['49', 'accelerator_pedal', '00', 0],
    ['4D', 'time_with_mil', '00 5F', 95],
    ['4E', 'time_since_clear', '04 9C', 1180],
    ['5B', 'hybrid_battery_remaining', 'FF', 100],
    ['5E', 'fuel_rate', '00 0F', 0.75],
    ['2D', 'egr_error', '80', 0],
    ['2D', 'egr_error', '00', -100],
    ['47', 'throttle_b', 'FF', 100],
    ['4A', 'accelerator_pedal_e', '00', 0],
    ['4C', 'commanded_throttle', 'FF', 100],
    ['52', 'ethanol_percent', 'FF', 100],
    ['59', 'fuel_rail_abs_pressure', '01 F4', 5000],
    ['5A', 'relative_accelerator_pedal', '00', 0],
    ['5D', 'injection_timing', '69 00', 0],
    ['5D', 'injection_timing', '00 00', -210],
    ['61', 'driver_demand_torque', '7D', 0],
    ['62', 'actual_torque', 'FF', 130],
    ['62', 'actual_torque', '00', -125],
    ['63', 'reference_torque', '01 90', 400],
    ['24', 'o2_b1s1_lambda', '80 00 30 00', 1],
    ['24', 'o2_b1s1_lambda', 'C0 00 FF FF', 1.5],
    ['34', 'o2_b1s1_lambda_pid34', '80 00 80 00', 1],
    ['34', 'o2_b1s1_lambda_pid34', '00 00 00 00', 0],
    ['18', 'o2_b2s1_voltage', '5A FF', 0.45],
    ['16', 'o2_b2s1_voltage_pid16', 'C8 80', 1],
    ['19', 'o2_b2s2_voltage', '8C FF', 0.7],
    ['17', 'o2_b2s2_voltage_pid17', '00 FF', 0],
    ['28', 'o2_b2s1_lambda', '80 00 30 00', 1],
    ['26', 'o2_b2s1_lambda_pid26', 'C0 00 FF FF', 1.5],
    ['38', 'o2_b2s1_lambda_pid38', '80 00 80 00', 1],
    ['36', 'o2_b2s1_lambda_pid36', 'C0 00 7F 00', 1.5],
  ];

  for (const [code, name, bytesHex, expected] of cases) {
    const def = PID_BY_CODE.get(code);
    assert.ok(def, `Missing PID ${code}`);
    assert.equal(def.name, name);
    const actual = def.parse(hexBytes(bytesHex));
    assert.ok(
      Math.abs(actual - expected) <= 1e-9,
      `${name} (${code}) [${bytesHex}]: expected ${expected}, got ${actual}`,
    );
  }
});

test('with a maximum of the car itself, the highest raw number stands for it; 0 keeps the usual scale', () => {
  const read = (code, bytesHex, max) => Math.round(decodeSensor(PID_BY_CODE.get(code), hexBytes(bytesHex), max) * 1000) / 1000;
  for (const [code, bytesHex, max, expected] of [
    ['0B', 'FF', 350, 350], ['0B', '64', 350, 137.255], ['0B', '64', 0, 100],
    ['10', 'FF FF', 1000, 1000], ['10', '10 00', 1000, 62.501], ['10', '10 00', 0, 40.96],
    ...['24', '26', '28', '34', '36', '38'].flatMap(code => [[code, 'FF FF 00 00', 4, 4], [code, '40 00 12 34', 4, 1], [code, '40 00 12 34', 0, 0.5]]),
    ['44', '40 00', 4, 1], ['44', '40 00', 0, 0.5],
  ]) assert.equal(read(code, bytesHex, max), expected, `${code} ${bytesHex}, maximum ${max}`);
  assert.deepEqual(PIDS.filter(p => p.max).map(p => p.pid), ['0B', '10', '24', '26', '28', '34', '36', '38', '44']);
});

test('every PID encode stays in 0-255 and round-trips within one resolution step', () => {
  const samplesByCode = {
    '04': { step: 100 / 255, values: [0, 23.5, 100] },
    '05': { step: 1, values: [-40, 0, 89, 215] },
    '06': { step: 100 / 128, values: [-100, 0, 1.6, 50] },
    '07': { step: 100 / 128, values: [-100, 0, 3.1, 50] },
    '08': { step: 100 / 128, values: [-100, 0, 0.8, 50] },
    '09': { step: 100 / 128, values: [-100, 0, 2.3, 50] },
    '0B': { step: 1, values: [0, 32, 255] },
    '0C': { step: 0.25, values: [0, 748, 2210, 8000] },
    '0D': { step: 1, values: [0, 98, 255] },
    '0E': { step: 0.5, values: [-64, 0, 12, 63.5] },
    '0F': { step: 1, values: [-40, 25, 120] },
    '10': { step: 0.01, values: [0, 3.1, 150.25, 655.35] },
    '11': { step: 100 / 255, values: [0, 14.9, 100] },
    '14': { step: 0.005, values: [0, 0.45, 1.275] },
    '15': { step: 0.005, values: [0, 0.66, 1.275] },
    '1F': { step: 1, values: [0, 640, 65535] },
    '21': { step: 1, values: [0, 128, 65535] },
    '2F': { step: 100 / 255, values: [0, 62, 100] },
    '30': { step: 1, values: [0, 18, 255] },
    '31': { step: 1, values: [0, 350, 65535] },
    '32': { step: 0.25, values: [-8192, -500, -0.25, 0, 100, 8191.75] },
    '33': { step: 1, values: [0, 100, 255] },
    '3C': { step: 0.1, values: [-40, 0, 421, 1000] },
    '3D': { step: 0.1, values: [-40, 0, 421, 1000] },
    '3E': { step: 0.1, values: [-40, 0, 421, 1000] },
    '3F': { step: 0.1, values: [-40, 0, 421, 1000] },
    '42': { step: 0.001, values: [0, 12.5, 14.32, 65.535] },
    '46': { step: 1, values: [-40, 26, 80] },
    '5C': { step: 1, values: [-40, 96, 150] },
    '0A': { step: 3, values: [0, 300, 765] },
    '23': { step: 10, values: [0, 5000, 655350] },
    '2C': { step: 100 / 255, values: [0, 12, 100] },
    '2E': { step: 100 / 255, values: [0, 12.2, 100] },
    '43': { step: 100 / 255, values: [0, 21.2, 25700] },
    '44': { step: 2 / 65536, values: [0, 0.8, 1, 1.999] },
    '45': { step: 100 / 255, values: [0, 3.1, 100] },
    '49': { step: 100 / 255, values: [0, 18, 100] },
    '4D': { step: 1, values: [0, 95, 65535] },
    '4E': { step: 1, values: [0, 1180, 65535] },
    '5B': { step: 100 / 255, values: [0, 57, 100] },
    '5E': { step: 0.05, values: [0, 0.75, 3276.75] },
    '2D': { step: 100 / 128, values: [-100, 0, 4.7, 99.2] },
    '47': { step: 100 / 255, values: [0, 14.9, 100] },
    '4A': { step: 100 / 255, values: [0, 9, 100] },
    '4C': { step: 100 / 255, values: [0, 3.1, 100] },
    '52': { step: 100 / 255, values: [0, 10, 85, 100] },
    '59': { step: 10, values: [0, 5000, 655350] },
    '5A': { step: 100 / 255, values: [0, 18, 100] },
    '5D': { step: 1 / 128, values: [-210, 0, 4.5, 301.99] },
    '61': { step: 1, values: [-125, 0, 42, 130] },
    '62': { step: 1, values: [-125, 0, 38, 130] },
    '63': { step: 1, values: [0, 400, 65535] },
    '24': { step: 2 / 65536, values: [0, 0.8, 1, 1.06, 1.999] },
    '34': { step: 2 / 65536, values: [0, 0.8, 1, 1.06, 1.999] },
    '16': { step: 0.005, values: [0, 0.45, 1.275] },
    '18': { step: 0.005, values: [0, 0.45, 1.275] },
    '17': { step: 0.005, values: [0, 0.7, 1.275] },
    '19': { step: 0.005, values: [0, 0.7, 1.275] },
    '26': { step: 2 / 65536, values: [0, 0.8, 1, 1.06, 1.999] },
    '28': { step: 2 / 65536, values: [0, 0.8, 1, 1.06, 1.999] },
    '36': { step: 2 / 65536, values: [0, 0.8, 1, 1.06, 1.999] },
    '38': { step: 2 / 65536, values: [0, 0.8, 1, 1.06, 1.999] },
    'A6': { step: 0.1, values: [0, 84213.6, 429496729.5] },
  };

  for (const def of PIDS) {
    const spec = samplesByCode[def.pid];
    assert.ok(spec, `Missing round-trip test specification for PID ${def.pid} (${def.name})`);
    for (const value of spec.values) {
      const encoded = def.encode(value);
      assert.equal(encoded.length, def.bytes, `${def.name}: byte length`);
      for (const byte of encoded) {
        assert.ok(
          Number.isInteger(byte) && byte >= 0 && byte <= 255,
          `${def.name}: byte ${byte} out of 0..255 for value ${value}`,
        );
      }
      const decoded = def.parse(encoded);
      assert.ok(
        Math.abs(decoded - value) <= spec.step + 1e-9,
        `${def.name}: round-trip(${value}) = ${decoded}, exceeds step ${spec.step}`,
      );
    }
  }
});

test('sensor names: common other names, PID codes and suggestions', async () => {
  const { resolvePidName, unknownPidMessage } = await import('../dist/pids.js');
  for (const [input, name] of [
    ['rpm', 'rpm'], [' RPM ', 'rpm'], ['speed', 'vehicle_speed'], ['Vehicle Speed', 'vehicle_speed'], ['coolant', 'coolant_temp'],
    ['water-temp', 'coolant_temp'], ['battery', 'module_voltage'], ['水温', 'coolant_temp'], ['回転数', 'rpm'], ['010C', 'rpm'],
    ['0D', 'vehicle_speed'], ['01 05', 'coolant_temp'], ['soc', 'hybrid_battery_remaining'], ['lambda', 'commanded_lambda'],
    ['ethanol', 'ethanol_percent'], ['torque', 'actual_torque'], ['015D', 'injection_timing'], ['4a', 'accelerator_pedal_e'],
    ['wideband', 'o2_b1s1_lambda'], ['measured lambda', 'o2_b1s1_lambda'], ['0124', 'o2_b1s1_lambda'], ['34', 'o2_b1s1_lambda_pid34'], ['o2 bank2', 'o2_b2s1_voltage'], ['0118', 'o2_b2s1_voltage'], ['16', 'o2_b2s1_voltage_pid16'], ['28', 'o2_b2s1_lambda'], ['0138', 'o2_b2s1_lambda_pid38'], ['36', 'o2_b2s1_lambda_pid36'],
  ]) {
    assert.deepEqual(resolvePidName(input), { name }, input);
  }
  assert.deepEqual(resolvePidName('coolant_tmp'), { suggestions: ['coolant_temp'] });
  assert.deepEqual(resolvePidName('fuel_presure').suggestions.slice(0, 1), ['fuel_pressure']);
  assert.ok(resolvePidName('fuel').name === 'fuel_level');
  assert.deepEqual(resolvePidName('zzzzzz'), { suggestions: [] });
  assert.deepEqual(resolvePidName('boost'), { suggestions: [] }, 'boost is not guessed as manifold pressure');
  assert.equal(unknownPidMessage('coolant_tmp', ['coolant_temp']), 'Unknown sensor name "coolant_tmp". Did you mean: coolant_temp? The read_live_data description lists every name.');
});
