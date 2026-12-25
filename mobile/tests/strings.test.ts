import assert from 'node:assert/strict';
import test from 'node:test';
import { LANGUAGES } from '../src/components/locale';
import { messages, monitorNames } from '../src/components/strings';

test('every language has the same screen text keys and monitor names, and none is left empty', () => {
  assert.deepEqual(Object.keys(messages).sort(), [...LANGUAGES].sort());
  const keys = Object.keys(messages.en).sort();
  for (const language of LANGUAGES) {
    assert.deepEqual(Object.keys(messages[language]).sort(), keys, `${language} screen text`);
    assert.deepEqual(Object.keys(monitorNames[language]).sort(), Object.keys(monitorNames.en).sort(), `${language} monitor names`);
    for (const [key, value] of Object.entries(messages[language])) {
      // English and Spanish put the unit word for warm-ups nowhere; Japanese adds a counter.
      if (key !== 'times') assert(value.trim(), `${language}.${key} is empty`);
    }
  }
});

test('the Spanish text keeps the safety, privacy and "not a verdict" statements', () => {
  const es = messages.es;
  assert.match(es.safety, /No lo uses mientras conduces/);
  assert.match(es.private, /no pide el VIN ni borra códigos/);
  assert.match(es.realBody, /No se ha verificado con vehículos ni adaptadores reales/);
  assert.match(es.resultIntro, /no identifica la causa ni la pieza/);
  assert.match(es.incomplete, /no significa que todo esté bien/);
  assert.match(es.freezeHint, /por sí solo no indica una avería/);
  assert.match(es.help, /frenos, combustible, alta tensión.*profesional cualificado/);
  assert.match(es.noteSimulation, /NO ES UN REGISTRO DE UN VEHÍCULO REAL/);
  assert.equal(es.title.split('\n').length, messages.en.title.split('\n').length);
});
