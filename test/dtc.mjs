import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeDtcPair, encodeDtc, parseDtcPayload } from '../dist/dtc.js';

test('known DTC byte pairs encode and decode for each code family', () => {
  const cases = [
    ['P0420', [0x04, 0x20]],
    ['C1234', [0x52, 0x34]],
    ['B1234', [0x92, 0x34]],
    ['U1234', [0xd2, 0x34]],
  ];
  for (const [code, bytes] of cases) {
    assert.deepEqual(encodeDtc(code), bytes, code);
    assert.equal(decodeDtcPair(...bytes), code);
  }
});

test('encoding accepts case and surrounding whitespace but rejects invalid codes', () => {
  assert.deepEqual(encodeDtc('  p0420\t'), [0x04, 0x20]);
  for (const invalid of ['', 'P4420', 'P04G0', 'P042', 'X1234']) {
    assert.throws(() => encodeDtc(invalid), /Invalid DTC/);
  }
});

test('zero byte pair is filler, not a diagnostic code', () => {
  assert.equal(decodeDtcPair(0x00, 0x00), null);
});

test('code lists of older protocols are plain pairs filled up with zeros; no data at all is not an empty list', () => {
  assert.deepEqual(parseDtcPayload([0x01, 0x33, 0x01, 0x34, 0x01, 0x35, 0x01, 0x36, 0, 0, 0, 0]), ['P0133', 'P0134', 'P0135', 'P0136']);
  assert.deepEqual(parseDtcPayload([0, 0, 0, 0, 0, 0]), []);
  assert.throws(() => parseDtcPayload([]), /Incomplete DTC response/);
});

test('a code list that lost a byte on the way is an error, never a different code', () => {
  const without = (bytes, i) => bytes.filter((_, k) => k !== i);
  // CAN: count, then the codes.
  for (const list of [[1, 0x04, 0x20], [1, 0x01, 0x71], [2, 0x04, 0x20, 0x04, 0x55]]) {
    assert.equal(parseDtcPayload(list).length, list[0]);
    for (let i = 0; i < list.length; i++) assert.throws(() => parseDtcPayload(without(list, i)), /DTC response/, `${list} without byte ${i}`);
  }
  // Older protocols: three codes per line, filled up with zeros. P0171 without its first byte looked like C3100.
  for (const list of [[0x01, 0x71, 0, 0, 0, 0], [0x02, 0x01, 0, 0, 0, 0], [0x04, 0x20, 0x01, 0x71, 0, 0]]) {
    for (let i = 0; i < list.length; i++) assert.throws(() => parseDtcPayload(without(list, i)), /DTC response/, `${list} without byte ${i}`);
  }
  // Codes that end in 00 stay valid.
  assert.deepEqual(parseDtcPayload([1, 0x03, 0]), ['P0300']);
  assert.deepEqual(parseDtcPayload([2, 0xc1, 0, 0x03, 0]), ['U0100', 'P0300']);
  assert.deepEqual(parseDtcPayload([0]), []);
  assert.deepEqual(parseDtcPayload([3, 0x04, 0x20, 0x01, 0x71, 0x03, 0x01]), ['P0420', 'P0171', 'P0301']);
});
