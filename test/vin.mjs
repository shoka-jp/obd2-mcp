import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';
import { decodeVin, vinCheckDigit } from '../dist/vin.js';

// All VINs here are fictional or published textbook examples.
const NOW = new Date('2026-12-02T00:00:00Z');

test('check digit follows the North American rule', () => {
  assert.equal(vinCheckDigit('11111111111111111'), '1');
  assert.equal(vinCheckDigit('1M8GDM9AXKP042788'), 'X');
  assert.equal(vinCheckDigit('1HGFC2F56GA000042'), '6');
});

test('a North American VIN gives country, manufacturer, year and a required check digit', () => {
  const decoded = decodeVin('1HGFC2F56GA000042', NOW);
  assert.equal(decoded.wmi, '1HG');
  assert.equal(decoded.region, 'North America');
  assert.equal(decoded.country, 'United States');
  assert.equal(decoded.manufacturer, 'Honda');
  assert.deepEqual(decoded.model_year_candidates, [1986, 2016]);
  assert.equal(decoded.model_year_likely, 2016); // a letter in position 7
  assert.deepEqual(decoded.check_digit, { found: '6', expected: '6', matches: true, required_here: true });
  assert.match(decoded.note, /nothing was looked up/);
  assert.doesNotMatch(decoded.note, /does not match/);
});

test('a digit in position 7 points to the earlier year, and future years are left out', () => {
  assert.equal(decodeVin('1M8GDM9AXKP042788', NOW).model_year_likely, 1989);
  const y2027 = decodeVin('1HGFC2F50VA000042', NOW);
  assert.deepEqual(y2027.model_year_candidates, [1997, 2027]);
  const y2028 = decodeVin('1HGFC2F50WA000042', NOW);
  assert.deepEqual(y2028.model_year_candidates, [1998]);
  assert.equal(y2028.model_year_likely, 1998);
});

test('a wrong check digit where one is required is reported, not hidden', () => {
  const decoded = decodeVin('1HGFC2F50GA000042', NOW);
  assert.equal(decoded.check_digit.matches, false);
  assert.equal(decoded.check_digit.expected, '6');
  assert.match(decoded.note, /read it again/);
});

test('outside North America a mismatch or a missing year is not called a fault', () => {
  const decoded = decodeVin('JMZKF6W7A00000042', NOW);
  assert.equal(decoded.region, 'Asia');
  assert.equal(decoded.country, 'Japan');
  assert.equal(decoded.manufacturer, 'Mazda');
  assert.deepEqual(decoded.model_year_candidates, []);
  assert.equal(decoded.model_year_likely, null);
  assert.equal(decoded.check_digit.required_here, false);
  assert.match(decoded.note, /not a fault/);
  assert.doesNotMatch(decoded.note, /read it again/);

  const german = decodeVin('WVWZZZ1KZ6W000042', NOW);
  assert.equal(german.country, 'Germany');
  assert.equal(german.manufacturer, 'Volkswagen');
  assert.deepEqual(german.model_year_candidates, [2006]);
  assert.equal(german.model_year_likely, null); // position 10 need not be the year there
});

test('unknown identifiers stay null instead of being guessed', () => {
  const decoded = decodeVin('DZZ00000000000042', NOW);
  assert.equal(decoded.region, 'Africa');
  assert.equal(decoded.country, null);
  assert.equal(decoded.manufacturer, null);
  assert.equal(decoded.check_digit.required_here, null);
  assert.equal(decodeVin('7SAYGDEE0PF000042', NOW).region, 'North America');
  assert.equal(decodeVin('7A300000000000042', NOW).country, 'New Zealand');
  assert.equal(decodeVin('7A300000000000042', NOW).region, 'Oceania');
});

test('anything that is not a 17-character VIN is not decoded', () => {
  assert.equal(decodeVin('1HGFC2F59GA00004', NOW), null);
  assert.equal(decodeVin('1HGFC2F59GA00004O', NOW), null);
  assert.equal(decodeVin('', NOW), null);
});

test('read_vin returns the VIN with the offline decode', async (t) => {
  const server = buildServer(new Elm327(new MockTransport('catalyst')), true);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'vin-test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  t.after(async () => { await client.close(); await server.close(); });
  const data = JSON.parse((await client.callTool({ name: 'read_vin', arguments: {} })).content[0].text);
  assert.equal(data.vin, '1HGFC2F56GA000042');
  assert.equal(data.simulated, true);
  assert.equal(data.decoded.country, 'United States');
  assert.equal(data.decoded.check_digit.matches, true);
});
