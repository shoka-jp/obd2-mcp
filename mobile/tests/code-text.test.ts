import assert from 'node:assert/strict';
import test from 'node:test';
import { areasEs, areasJa, describeCodeLines, distinctCodes } from '../src/components/codeText';
import { describeDtc } from '../src/core/vendor/dtc-info';

test('a standard code is described by system, who defines it and its area, in both languages', () => {
  assert.deepEqual(describeCodeLines('P0420', 'en'), ['Powertrain (engine, transmission)',
    'Defined by the standard (the same meaning on every make)', 'Area: auxiliary emission controls']);
  assert.deepEqual(describeCodeLines('P0420', 'ja'), ['パワートレイン（エンジン・変速機など）',
    '規格で決められたコード（どのメーカーでも同じ意味）', '分野: 補助的な排出ガス制御']);
});

test('a manufacturer-defined code gets no area, and text that is not a code gets no description', () => {
  assert.deepEqual(describeCodeLines('P1234', 'en'), ['Powertrain (engine, transmission)',
    'Defined by the manufacturer (check information for this make and model)']);
  assert.equal(describeCodeLines('C3100', 'ja')?.[1], '規格のコードかメーカーのコードかは、番号によって変わります');
  assert.equal(describeCodeLines('P04', 'en'), null);
  assert.equal(describeCodeLines('X0420', 'ja'), null);
});

test('every area the shared parser can return has Japanese and Spanish text', () => {
  const hex = '0123456789ABCDEF';
  const areas = new Set<string>();
  for (const letter of 'PCBU') for (const type of '0123') for (const third of hex) {
    const area = describeDtc(`${letter}${type}${third}00`)?.area;
    if (area) areas.add(area);
  }
  assert(areas.size > 5);
  for (const area of areas) assert(areasJa[area], `Missing Japanese text for "${area}"`);
  for (const area of areas) assert(areasEs[area], `Missing Spanish text for "${area}"`);
  assert.deepEqual(Object.keys(areasEs), Object.keys(areasJa));
});

test('a code is described in Spanish with the same three lines', () => {
  assert.deepEqual(describeCodeLines('P0420', 'es'), ['Tren motriz (motor, transmisión)',
    'Definido por la norma (el mismo significado en todas las marcas)', 'Área: controles auxiliares de emisiones']);
  assert.equal(describeCodeLines('P1234', 'es')?.[1], 'Definido por el fabricante (consulta la información de esta marca y modelo)');
  assert.equal(describeCodeLines('X0420', 'es'), null);
});

test('codes that appear in several lists are described once, in screen order', () => {
  assert.deepEqual(distinctCodes([['P0420', 'P0171'], [], null, ['P0420']], 'P0171'), ['P0420', 'P0171']);
  assert.deepEqual(distinctCodes([null, null], null), []);
  assert.deepEqual(distinctCodes([[]], 'P0300'), ['P0300']);
});
