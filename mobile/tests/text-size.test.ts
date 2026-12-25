import assert from 'node:assert/strict';
import test from 'node:test';
import { isLargeText, previewTextScale, scaleText, STACK_FROM } from '../src/components/textSize';

test('rows are stacked from the larger text settings on, and never for a value that is not a scale', () => {
  assert.equal(isLargeText(1), false);
  assert.equal(isLargeText(1.15), false);
  assert.equal(isLargeText(STACK_FROM), true);
  assert.equal(isLargeText(2), true);
  for (const value of [undefined, null, '2', Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(isLargeText(value), false);
});

test('the preview scale is read from the address, and anything outside 1 to 3 is ignored', () => {
  assert.equal(previewTextScale('?textScale=2'), 2);
  assert.equal(previewTextScale('?a=b&textScale=1.5'), 1.5);
  assert.equal(previewTextScale('?textScale=3&x=1'), 3);
  for (const search of ['', '?', '?textScale=', '?textScale=0.5', '?textScale=4', '?textScale=-2', '?textScale=2x',
    '?textScale=abc', '?mytextScale=2', undefined, null, 2]) {
    assert.equal(previewTextScale(search), 1, String(search));
  }
});

test('only the text sizes of a style are scaled', () => {
  const style = { fontSize: 14, lineHeight: 21, letterSpacing: 1.2, padding: 16, minHeight: 52, color: '#193b42' };
  assert.deepEqual(scaleText(style, 2), { fontSize: 28, lineHeight: 42, letterSpacing: 2.4, padding: 16, minHeight: 52, color: '#193b42' });
  assert.equal(scaleText(style, 1), style);
  assert.deepEqual(scaleText({ flex: 1 }, 2), { flex: 1 });
});
