import assert from 'node:assert/strict';
import test from 'node:test';
import { buyerQuestions } from '../src/components/buyerText';
import { PhoneSession, type Observations } from '../src/core/session';
import { DemoTransport, type DemoScenario } from '../src/core/transport';

async function sample(scenario: DemoScenario): Promise<Observations> {
  const session = new PhoneSession(new DemoTransport(scenario), true);
  await session.connect();
  const result = await session.read();
  await session.close();
  return result;
}

test('a recently cleared car leads to questions about the clear, the permanent code and the unfinished checks', async () => {
  const lines = buyerQuestions(await sample('cleared'), 'en');
  assert.match(lines[0], /seller’s permission.*do not clear codes/);
  assert(lines.some(line => line.startsWith('Permanent code P0420 is present.') && line.includes('repair records')));
  assert(lines.includes('No code is stored, but a permanent code remains. Ask when and why codes were cleared, including a battery change.'));
  assert(lines.some(line => line.includes('(Catalyst, Evaporative system, Oxygen sensor)') && line.includes('this alone is not a problem')));
  assert(lines.some(line => line.includes('1 warm-up and 12 km')));
  assert(!lines.some(line => line.startsWith('Code ')));
  assert.match(lines.at(-1)!, /not a clean bill of health/);
  assert.match(lines.at(-2)!, /After the test drive/);
});

test('the Spanish questions keep the permission, the cautions and the inspection advice', async () => {
  const lines = buyerQuestions(await sample('cleared'), 'es');
  assert.equal(lines.length, buyerQuestions(await sample('cleared'), 'en').length);
  assert.match(lines[0], /permiso del vendedor.*no borres códigos/);
  assert(lines.some(line => line.startsWith('Códigos permanentes: P0420.') && line.includes('registros de reparación')));
  assert(lines.some(line => line.startsWith('No hay ningún código almacenado, pero queda un código permanente.')));
  assert(lines.some(line => line.includes('(Catalizador, Sistema evaporativo (EVAP), Sonda de oxígeno)') && line.includes('por sí solo no es un problema')));
  assert(lines.some(line => line.includes('1 calentamiento y 12 km')));
  assert.match(lines.at(-1)!, /no garantiza.*inspección previa a la compra/);
  const warning = buyerQuestions(await sample('warning'), 'es');
  assert(warning.some(line => line.startsWith('Códigos registrados: P0420.')));
  assert(warning.some(line => line.includes('128 km recorridos con el testigo encendido')));
});

test('a stored code and distance with the light on become questions, without the "why cleared" one', async () => {
  const lines = buyerQuestions(await sample('warning'), 'ja');
  assert(lines.some(line => line.startsWith('コード P0420 が記録されています。')));
  assert(lines.some(line => line.includes('警告灯が点いたまま 128 km')));
  assert(lines.some(line => line.startsWith('消去しても残るコード P0420 があります。')));
  assert(!lines.some(line => line.includes('保存されたコードがないのに')));
  assert(lines.some(line => line.includes('暖機 18 回・走行 350 km')));
});

test('nothing is concluded from readings the car did not give', async () => {
  const base = await sample('cleared');
  const unknown: Observations = { ...base, stored: null, pending: null, permanent: null, monitors: null,
    warmupsSinceClear: null, distanceSinceClear: null, distanceWithMil: null, milOn: null };
  const lines = buyerQuestions(unknown, 'en');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /Permanent codes could not be read.*does not mean there are none/);
  assert.match(lines[2], /After the test drive/);
});

test('a reading with nothing notable still ends with the re-read and inspection advice only', async () => {
  const base = await sample('cleared');
  const clean: Observations = { ...base, permanent: [], monitors: { supported: ['misfire', 'catalyst'], incomplete: [] },
    warmupsSinceClear: null, distanceSinceClear: null };
  assert.equal(buyerQuestions(clean, 'ja').length, 3);
  // A permanent code with an unknown stored list does not produce the "no code is stored" question.
  const partly: Observations = { ...base, stored: null };
  assert(!buyerQuestions(partly, 'en').some(line => line.startsWith('No code is stored')));
});
