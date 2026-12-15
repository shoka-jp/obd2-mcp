import assert from 'node:assert/strict';
import test from 'node:test';
import { contrast, palettes, schemeOf, TEXT_ON, type Scheme } from '../src/components/theme';

test('the contrast ratio follows the WCAG definition', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.equal(contrast('#777777', '#777777'), 1);
  assert.equal(contrast('#193b42', '#ffffff'), contrast('#ffffff', '#193b42'));
  // #767676 on white is the well-known grey that just passes 4.5:1.
  assert(contrast('#767676', '#ffffff') >= 4.5 && contrast('#777777', '#ffffff') < 4.5);
});

test('both palettes define the same colours as #rrggbb', () => {
  assert.deepEqual(Object.keys(palettes.dark).sort(), Object.keys(palettes.light).sort());
  for (const scheme of ['light', 'dark'] as Scheme[]) {
    for (const [name, value] of Object.entries(palettes[scheme])) assert.match(value, /^#[0-9a-f]{6}$/, `${scheme}.${name}`);
  }
});

test('every text colour keeps at least 4.5:1 against each surface it is drawn on, light and dark', () => {
  for (const scheme of ['light', 'dark'] as Scheme[]) {
    const colors = palettes[scheme];
    for (const [text, surfaces] of TEXT_ON) {
      for (const surface of surfaces) {
        const ratio = contrast(colors[text], colors[surface]);
        assert(ratio >= 4.5, `${scheme}: ${text} on ${surface} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test('the dark palette is dark and the light palette is light', () => {
  assert(contrast(palettes.dark.bg, '#000000') < 1.5);
  assert(contrast(palettes.light.bg, '#ffffff') < 1.5);
  assert(contrast(palettes.dark.card, palettes.dark.strong) > 7);
});

test('only an explicit dark setting selects the dark palette', () => {
  assert.equal(schemeOf('dark'), 'dark');
  for (const setting of ['light', 'unspecified', null, undefined]) assert.equal(schemeOf(setting), 'light');
});
