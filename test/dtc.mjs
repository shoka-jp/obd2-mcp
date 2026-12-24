import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeDtcPair, encodeDtc, isFilledUp, needsProtocol, parseDtcPayload } from '../dist/dtc.js';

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
  const eachWithout = (list, check) => list.forEach((_, i) => check(list.filter((_, k) => k !== i), `${list} without byte ${i}`));
  // CAN: count, then the codes.
  for (const list of [[1, 0x04, 0x20], [1, 0x01, 0x71], [1, 0x03, 0], [2, 0x04, 0x20, 0x04, 0x55]]) {
    assert.equal(parseDtcPayload(list, true).length, list[0]);
    eachWithout(list, (bytes, what) => assert.throws(() => parseDtcPayload(bytes, true), /Incomplete DTC response/, what));
  }
  // Older protocols: three codes per line, filled up with zeros. P0171 without its first byte looked like C3100,
  // P0011 without its second like no codes at all, and P0201 P0301 like P0103.
  for (const list of [[0x01, 0x71, 0, 0, 0, 0], [0x00, 0x11, 0, 0, 0, 0], [0x02, 0x01, 0x03, 0x01, 0, 0], [0x02, 0x01, 0x07, 0x05, 0x01, 0x20]]) {
    eachWithout(list, (bytes, what) => assert.throws(() => parseDtcPayload(bytes, false), /DTC response/, what));
  }
  // The same when the end is cut off: P0171 and P0300 looked like C3103, and P0011 like no codes at all.
  for (const bytes of [[0x01, 0x71, 0x03], [0x00]]) assert.throws(() => parseDtcPayload(bytes, false), /Incomplete DTC response/, `${bytes}`);
  // When the adapter does not name the protocol: an error, or still the codes the car sent (a list without its count).
  for (const list of [[1, 0x04, 0x20], [1, 0x01, 0x71], [2, 0x04, 0x20, 0x04, 0x55], [0x01, 0x71, 0, 0, 0, 0], [0x02, 0x01, 0, 0, 0, 0], [0x04, 0x20, 0x01, 0x71, 0, 0]]) {
    const codes = parseDtcPayload(list);
    eachWithout(list, (bytes, what) => {
      let read = codes;
      try { read = parseDtcPayload(bytes); } catch { /* an error is right as well */ }
      assert.deepEqual(read, codes, what);
    });
  }
  // Codes that end in 00 stay valid.
  assert.deepEqual(parseDtcPayload([1, 0x03, 0]), ['P0300']);
  assert.deepEqual(parseDtcPayload([2, 0xc1, 0, 0x03, 0]), ['U0100', 'P0300']);
  assert.deepEqual(parseDtcPayload([0]), []);
  assert.deepEqual(parseDtcPayload([3, 0x04, 0x20, 0x01, 0x71, 0x03, 0x01]), ['P0420', 'P0171', 'P0301']);
});

test('whole code lists stay readable: empty slots, zeros within the stated length, lines that are not filled up', () => {
  for (const [bytes, codes] of [[[1, 0, 0], []], [[0, 0], []], [[0x04, 0x20], ['P0420']], [[2, 0x04, 0x20, 0x03, 0], ['P0420', 'P0300']], [[2, 0x04, 0x20, 0, 0x11], ['P0420', 'P0011']]]) {
    assert.deepEqual(parseDtcPayload(bytes), codes, `${bytes}`);
  }
  // These can also be a list of the other kind that lost a byte, so the protocol decides.
  for (const [bytes, codes, can] of [
    [[1, 0x04, 0x20, 0, 0], ['P0420'], true], [[1, 0x03, 0, 0, 0], ['P0300'], true], [[2, 0x04, 0x20, 0, 0], ['P0420'], true], [[0, 0, 0, 0, 0], [], true],
    [[0x01, 0x71, 0x03, 0], ['P0171', 'P0300'], false],
  ]) {
    assert.deepEqual(parseDtcPayload(bytes, can), codes, `${bytes}`);
    for (const unsure of [undefined, !can]) assert.throws(() => parseDtcPayload(bytes, unsure), /Incomplete DTC response/, `${bytes}`);
  }
});

test('a CAN list that the car fills up with zeros: on an older car the same bytes are other codes, so the protocol decides', () => {
  for (const [bytes, can, older] of [
    [[1, 0x04, 0x20, 0, 0, 0], ['P0420'], ['P0104', 'P2000']],
    [[2, 0x04, 0x20, 0x01, 0x71, 0], ['P0420', 'P0171'], ['P0204', 'P2001', 'C3100']],
    [[1, 0x03, 0, 0, 0, 0], ['P0300'], ['P0103']],
    [[1, 0x71, 0, 0, 0, 0], ['C3100'], ['P0171']],
    // Two frames: three codes and five zeros, or two lines of an older car.
    [[3, 0x01, 0x03, 0x02, 0x03, 0x03, 0x07, 0, 0, 0, 0, 0], ['P0103', 'P0203', 'P0307'], ['P0301', 'P0302', 'P0303', 'P0700']],
  ]) {
    assert.deepEqual([parseDtcPayload(bytes, true), parseDtcPayload(bytes, false)], [can, older], `${bytes}`);
    assert.deepEqual([needsProtocol(bytes), isFilledUp(bytes)], [true, true], `${bytes}`);
  }
  // Anything else behind the codes is not such a list. On an older car these are three codes.
  for (const bytes of [[1, 0x04, 0x20, 0xaa, 0xaa, 0xaa], [1, 0x04, 0x20, 0, 0x11, 0], [2, 0x41, 0xe3, 0x03, 0x4a, 0x01]]) {
    assert.throws(() => parseDtcPayload(bytes, true), /Incomplete DTC response/, `${bytes}`);
    assert.equal(parseDtcPayload(bytes, false).length, 3, `${bytes}`);
    assert.deepEqual([needsProtocol(bytes), isFilledUp(bytes)], [true, false], `${bytes}`);
  }
  // What is left of the lists of two modules: 00 and 01 03 8D without the line end and the 4A between them, 00 and
  // 02 04 20 01 71 the same way, or without the first list.
  for (const [bytes, older] of [[[0, 0x01, 0x03, 0x8d], ['P0001', 'P038D']], [[0, 0x02, 0x04, 0x20, 0x01, 0x71], ['P0002', 'P0420', 'P0171']], [[0x4a, 0x02, 0x04, 0x20, 0x01, 0x71], ['C0A02', 'P0420', 'P0171']]]) {
    assert.throws(() => parseDtcPayload(bytes, true), /Incomplete DTC response/, `${bytes}`);
    assert.deepEqual([parseDtcPayload(bytes, false), needsProtocol(bytes)], [older, true], `${bytes}`);
  }
  assert.throws(() => parseDtcPayload([0, 0x01, 0x03, 0x8d]), /Incomplete DTC response/);
  // Without codes, and with the other sizes of a CAN list, nothing has to be asked.
  for (const bytes of [[0], [1, 0x04, 0x20], [3, 0x04, 0x20, 0x01, 0x71, 0x03, 0x01], [0, 0], [0, 0, 0, 0, 0, 0]]) assert.equal(needsProtocol(bytes), false, `${bytes}`);
});
