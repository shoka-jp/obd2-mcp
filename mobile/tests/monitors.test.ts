import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeMonitors } from '../src/core/monitors';

test('spark-ignition monitors report what is fitted and what has not finished', () => {
  // B = 0x07: misfire, fuel system and components fitted and complete.
  // C = 0xE5: catalyst, evaporative system, both oxygen sensor monitors and EGR fitted.
  // D = 0x04: the evaporative system monitor has not finished.
  const summary = decodeMonitors([0x81, 0x07, 0xe5, 0x04]);
  assert.deepEqual(summary.supported, ['misfire', 'fuel_system', 'components',
    'catalyst', 'evaporative_system', 'oxygen_sensor', 'oxygen_sensor_heater', 'egr_system']);
  assert.deepEqual(summary.incomplete, ['evaporative_system']);
});

test('an incomplete bit for a monitor the vehicle does not have is ignored', () => {
  const summary = decodeMonitors([0x00, 0x77, 0x01, 0xff]);
  assert.deepEqual(summary.supported, ['misfire', 'fuel_system', 'components', 'catalyst']);
  assert.deepEqual(summary.incomplete, ['misfire', 'fuel_system', 'components', 'catalyst']);
});

test('compression-ignition engines use the diesel monitor names', () => {
  // B bit 3 marks compression ignition. C = 0xEB lists the six diesel monitors; D = 0x40 is the particulate filter.
  const summary = decodeMonitors([0x00, 0x0f, 0xeb, 0x40]);
  assert.deepEqual(summary.supported, ['misfire', 'fuel_system', 'components',
    'nmhc_catalyst', 'nox_scr', 'boost_pressure', 'exhaust_gas_sensor', 'pm_filter', 'egr_vvt_system']);
  assert.deepEqual(summary.incomplete, ['pm_filter']);
});

test('reserved diesel bits never become monitors, and a short response is rejected', () => {
  assert.deepEqual(decodeMonitors([0x00, 0x08, 0x14, 0x14]).supported, []);
  assert.throws(() => decodeMonitors([0x00, 0x07, 0xe5]));
});
