// What the name of an adapter and the commands that it does not know tell the owner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adapterNote } from '../dist/adapter-note.js';
import { runCheck } from '../dist/check.js';
import { MockTransport } from '../dist/mock.js';
import { carWith, ENGINE, says } from './car-fakes.mjs';

test('a version that never existed shows a copy of the chip; a copy is no fault', () => {
  for (const name of ['ELM327 v1.5', 'ELM327 V1.5', 'ELM327 v1.5a', 'elm327 1.5', 'ELM 327 v1.6', 'ELM327 v3.0']) {
    assert.match(adapterNote(name), /never released a version \d\.\d.*holds a copy.*That alone is no fault.*try another adapter/, name);
  }
  assert.match(adapterNote('ELM327 v2.1'), /call themselves version 2\.1.*only a part of the commands.*That alone is no fault/);
  for (const name of ['ELM327 v1.0', 'ELM327 v1.2a', 'ELM327 v1.4b', 'ELM327 v2.2', 'ELM327 v2.3', 'OBDLink MX', 'OBDII v1.5', 'ELM327', '', 'ELM327 v1.5 (obd2-mcp mock)']) assert.equal(adapterNote(name), undefined, name);
});

/** The adapter of car-fakes.mjs with another name, which does not know some commands. */
function adapterCalled(name, unknown = []) {
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'] }) } });
  return { ...car, get hadNul() { return false; }, sendRaw: async command => (unknown.includes(command) ? `${command}\r?\r\r` : /^AT[ZI]$/.test(command) ? `${name}\r` : car.sendRaw(command)) };
}
const check = transport => runCheck({ transport, mock: false, kind: 'test', how: 'test' });

test('the check says what the name means and which commands the adapter did not know', async () => {
  const copy = await check(adapterCalled('ELM327 v1.5', ['ATS0', 'ATDPN']));
  assert.match(copy, /\n- Adapter: ELM327 v1\.5\n- About this adapter: The maker of the ELM327 chip never released a version 1\.5, .*\n- Commands that it did not know: ATS0, ATDPN\n- Voltage/);
  assert.match(copy, /Trouble codes \(03, 07\) \| OK: 1 stored/, 'it still works');
  const good = await check(adapterCalled('ELM327 v2.3'));
  assert.doesNotMatch(good, /About this adapter|did not know/);
  assert.doesNotMatch(await runCheck({ transport: new MockTransport('catalyst'), mock: true, kind: 'mock', how: 'test' }), /About this adapter|did not know/);
});
