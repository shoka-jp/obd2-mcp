import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonLines } from '../src/components/compareText';
import { compareObservations } from '../src/core/compare';
import { PhoneSession, type Observations } from '../src/core/session';
import { DemoTransport, type DemoScenario } from '../src/core/transport';

async function sample(scenario: DemoScenario): Promise<Observations> {
  const session = new PhoneSession(new DemoTransport(scenario), true);
  await session.connect();
  const result = await session.read();
  await session.close();
  return result;
}

test('codes cleared between two readings show as a cleared light, a missing code and reset monitors', async () => {
  const comparison = compareObservations(await sample('warning'), await sample('cleared'));
  assert.equal(comparison.milChange, 'off');
  assert.deepEqual(comparison.codes, [{ list: 'stored', added: [], gone: ['P0420'] }]);
  assert.deepEqual(comparison.monitorsReset, ['catalyst', 'oxygen_sensor']);
  assert.deepEqual(comparison.monitorsCompleted, []);
  assert.equal(comparison.clearedBetween, true);
  assert.deepEqual(comparison.notCompared, []);
  assert.equal(comparison.changed, true);
  const lines = comparisonLines(comparison, 'en');
  assert.match(lines[0], /consistent with codes being cleared/);
  assert(lines.includes('The warning light went off.'));
  assert(lines.includes('Stored codes: no longer listed: P0420'));
  assert(lines.includes('Self-checks that went back to unfinished: Catalyst, Oxygen sensor'));
  assert(comparisonLines(comparison, 'ja').includes('保存されたコードからなくなったもの：P0420'));
  const spanish = comparisonLines(comparison, 'es');
  assert.equal(spanish.length, lines.length);
  assert.match(spanish[0], /los códigos se borraron entre las dos lecturas/);
  assert(spanish.includes('El testigo se ha apagado.'));
  assert(spanish.includes('Códigos almacenados: ya no aparecen: P0420'));
  assert(spanish.includes('Autocomprobaciones que volvieron a quedar sin terminar: Catalizador, Sonda de oxígeno'));
});

test('a fault that returns after driving shows as new codes and finished monitors, not as a clear', async () => {
  const comparison = compareObservations(await sample('cleared'), await sample('warning'));
  assert.equal(comparison.milChange, 'on');
  assert.deepEqual(comparison.codes, [{ list: 'stored', added: ['P0420'], gone: [] }]);
  assert.deepEqual(comparison.monitorsCompleted, ['catalyst', 'oxygen_sensor']);
  assert.deepEqual(comparison.monitorsReset, []);
  assert.equal(comparison.clearedBetween, false);
});

test('the sample read again after a test drive shows a new pending code and a finished monitor, not a clear', async () => {
  const comparison = compareObservations(await sample('cleared'), await sample('afterDrive'));
  assert.equal(comparison.milChange, null);
  assert.deepEqual(comparison.codes, [{ list: 'pending', added: ['P0420'], gone: [] }]);
  assert.deepEqual(comparison.monitorsCompleted, ['oxygen_sensor']);
  assert.deepEqual(comparison.monitorsReset, []);
  assert.equal(comparison.clearedBetween, false);
  assert.deepEqual(comparisonLines(comparison, 'ja'), ['保留中のコードに新しく出たもの：P0420', '完了に変わった自己診断：O2センサー']);
});

test('two identical readings report no difference', async () => {
  const comparison = compareObservations(await sample('warning'), await sample('warning'));
  assert.equal(comparison.changed, false);
  assert.deepEqual(comparisonLines(comparison, 'en'), ['No differences in the items that could be compared.']);
});

test('items unknown in either reading are listed as not compared instead of unchanged', async () => {
  const earlier = await sample('warning');
  const later: Observations = { ...earlier, milOn: null, stored: null, permanent: null, monitors: null };
  const comparison = compareObservations(earlier, later);
  assert.deepEqual(comparison.notCompared, ['mil', 'stored', 'permanent', 'monitors']);
  assert.equal(comparison.changed, false);
  assert.equal(comparison.clearedBetween, false);
  assert.deepEqual(comparisonLines(comparison, 'en'), ['No differences in the items that could be compared.',
    'Could not be compared: Warning light, Stored codes, Permanent codes, The car’s own self-checks']);
});

test('counters that went down mark a clear even when no code was stored before', async () => {
  const earlier = await sample('cleared');
  const later: Observations = { ...earlier, warmupsSinceClear: 0, distanceSinceClear: 0 };
  assert.equal(compareObservations(earlier, later).clearedBetween, true);
  const unknown: Observations = { ...earlier, warmupsSinceClear: null, distanceSinceClear: null };
  assert.equal(compareObservations(earlier, unknown).clearedBetween, false);
});

test('a monitor the later reading no longer lists is neither finished nor reset', async () => {
  const earlier = await sample('cleared');
  const later: Observations = { ...earlier, monitors: { supported: ['misfire'], incomplete: [] } };
  const comparison = compareObservations(earlier, later);
  assert.deepEqual(comparison.monitorsCompleted, []);
  assert.deepEqual(comparison.monitorsReset, []);
});
