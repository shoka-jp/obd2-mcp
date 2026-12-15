import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describeDtc, codeInfo } from '../dist/dtc-info.js';
import { buildServer } from '../dist/server.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';

test('describeDtc reports the system and who defines the meaning', () => {
  const cases = {
    P0420: ['powertrain', 'sae'],
    P2187: ['powertrain', 'sae'],
    P1234: ['powertrain', 'manufacturer'],
    P3000: ['powertrain', 'manufacturer'],
    P33FF: ['powertrain', 'manufacturer'],
    P3400: ['powertrain', 'sae'],
    C0035: ['chassis', 'sae'],
    C1234: ['chassis', 'manufacturer'],
    B2AAA: ['body', 'manufacturer'],
    B3000: ['body', 'varies'],
    U0100: ['network', 'sae'],
  };
  for (const [code, [system, definition]] of Object.entries(cases)) {
    const { area, ...rest } = describeDtc(code);
    assert.deepEqual(rest, { system, definition }, code);
    if (definition !== 'sae') assert.equal(area, undefined, code);
  }
  for (const invalid of ['', 'P042', 'P4420', 'X0100', 'p0420', 'P04G0']) {
    assert.equal(describeDtc(invalid), null, invalid);
  }
});

test('describeDtc adds the area for SAE-defined codes in well-known ranges only', () => {
  const areas = {
    P0171: 'fuel and air metering',
    P0300: 'ignition system or misfire',
    P0420: 'auxiliary emission controls',
    P0500: 'vehicle speed, idle control and auxiliary inputs',
    P0700: 'transmission',
    P0A80: 'hybrid or electric propulsion',
    P2187: 'fuel and air metering and auxiliary emission controls',
    U0100: 'lost communication with a control module',
  };
  for (const [code, area] of Object.entries(areas)) assert.equal(describeDtc(code).area, area, code);
  // Manufacturer-defined codes and ranges that are not listed get no area, not a guess.
  for (const code of ['P1300', 'P0F00', 'P2900', 'P3400', 'C0035', 'B0001', 'U1100', 'U0500']) {
    assert.equal('area' in describeDtc(code), false, code);
  }
});

test('codeInfo lists each distinct code once and is undefined when empty', () => {
  assert.equal(codeInfo([]), undefined);
  assert.equal(codeInfo([null, undefined]), undefined);
  assert.deepEqual(Object.keys(codeInfo(['P0420', 'P0420', 'P1234'])), ['P0420', 'P1234']);
});

async function session(t, scenario) {
  const server = buildServer(new Elm327(new MockTransport(scenario)), true);
  const client = new Client({ name: 'code-info-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  return async name => JSON.parse((await client.callTool({ name, arguments: {} })).content[0].text);
}

test('code tools attach code_info for the codes they return', async t => {
  const call = await session(t, 'catalyst');
  const dtcs = await call('read_dtcs');
  assert.deepEqual(dtcs.stored_dtcs, ['P0420']);
  assert.deepEqual(dtcs.code_info, { P0420: { system: 'powertrain', definition: 'sae', area: 'auxiliary emission controls' } });
  const permanent = await call('read_permanent_dtcs');
  assert.deepEqual(permanent.code_info, { P0420: { system: 'powertrain', definition: 'sae', area: 'auxiliary emission controls' } });
  const freeze = await call('read_freeze_frame');
  assert.equal(freeze.freeze_frame.dtc, 'P0420');
  assert.deepEqual(freeze.code_info, { P0420: { system: 'powertrain', definition: 'sae', area: 'auxiliary emission controls' } });
});

test('no code_info when there are no codes', async t => {
  const call = await session(t, 'healthy');
  const dtcs = await call('read_dtcs');
  assert.deepEqual(dtcs.stored_dtcs, []);
  assert.equal('code_info' in dtcs, false);
});
