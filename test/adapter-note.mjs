// What the name of an adapter and the commands that it does not know tell the owner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { adapterNote } from '../dist/adapter-note.js';
import { runCheck } from '../dist/check.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';
import { carWith, ENGINE, says } from './car-fakes.mjs';

test('a version that never existed shows a copy of the chip; a copy is no fault, and buying comes last', () => {
  const calm = /Many copies work: this alone is no fault, and no reason to buy another adapter\. If .* although the ignition is on.*this adapter on another car, or a borrowed one/;
  for (const name of ['ELM327 v1.5', 'ELM327 V1.5', 'ELM327 v1.5a', 'ELM327  V 1.5', 'elm327 1.5', 'ELM 327 v1.6', 'ELM327 v3.0', '|ELM327 v1.5', 'zELM327 v1.5.']) {
    assert.match(adapterNote(name), /never released a version \d\.\d.*holds a copy/, name);
    assert.match(adapterNote(name), calm, name);
  }
  assert.match(adapterNote('ELM327 v2.1'), /2\.1 is a real one, but many copies .*only a part of the commands/);
  assert.match(adapterNote('ELM327 v2.1'), calm);
  // Released versions, other names, and forms of a version that are not known.
  for (const name of ['ELM327 v1.0', 'ELM327 v1.2a', 'ELM327 v1.4b', 'ELM327 v2.2', 'ELM327 v2.3', 'OBDLink MX', 'STN1110 v4.2.0', 'vLinker MC', 'OBDII v1.5', 'ELM327', 'ELM327 v2.3BT', 'ELM327 v.5', '', 'ELM327 v1.5 (obd2-mcp mock)']) assert.equal(adapterNote(name), undefined, name);
});

/** The adapter of car-fakes.mjs with another name, which does not know some commands. */
function adapterCalled(name, unknown = []) {
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'] }) } });
  return { ...car, get hadNul() { return false; }, sendRaw: async command => (unknown.includes(command) ? `${command}\r?\r\r` : /^AT[ZI]$/.test(command) ? `${name}\r` : car.sendRaw(command)) };
}

test('connection_status and use_adapter give the note, and tell the AI to keep it until readings fail', async t => {
  let next = { transport: adapterCalled('ELM327 v2.1'), mock: false };
  const server = buildServer(new Elm327(adapterCalled('ELM327 v1.5')), false, { reportDir: null, connect: () => next });
  const client = new Client({ name: 'adapter-note-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  const note = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text).adapter_note;
  assert.match(await note('connection_status'), /a version 1\.5, .* As long as the readings work, do not bring this up\.$/);
  assert.match(await note('use_adapter', { connection: 'serial:COM3' }), /^Version 2\.1 .* do not bring this up\.$/);
  next = { transport: adapterCalled('ELM327 v2.3'), mock: false };
  assert.equal(await note('use_adapter', { connection: 'serial:COM4' }), undefined);
  next = { transport: new MockTransport('catalyst'), mock: true };
  assert.equal(await note('use_adapter', { connection: 'mock' }), undefined);
  assert.equal(await note('connection_status'), undefined);
});

const check = transport => runCheck({ transport, mock: false, kind: 'test', how: 'test' });

test('the check says what the name means and which commands the adapter did not know', async () => {
  const copy = await check(adapterCalled('ELM327 v1.5', ['ATS0', 'ATDPN']));
  assert.match(copy, /\n- Adapter: ELM327 v1\.5\n- About this adapter: The maker of the ELM327 chip never released a version 1\.5, .*\n- Commands that it did not know: ATS0, ATDPN\n- Voltage/);
  assert.match(copy, /Trouble codes \(03, 07\) \| OK: 1 stored/, 'it still works');
  assert.doesNotMatch(copy, /bring this up/, 'that is for the AI');
  const good = await check(adapterCalled('ELM327 v2.3'));
  assert.doesNotMatch(good, /About this adapter|did not know/);
  assert.doesNotMatch(await runCheck({ transport: new MockTransport('catalyst'), mock: true, kind: 'mock', how: 'test' }), /About this adapter|did not know/);
});

test('an adapter that cannot be started because it does not know a command has still answered', async () => {
  for (const [command, expected] of [
    ['ATSP0', /\| Trouble codes \(03, 07\) \| failed: Adapter rejected ATSP0: \? \|[^]*What to try for the first failed step: The adapter does not know a command/],
    ['ATI', /\| Adapter answers \(ATZ, ATI\) \| failed: [^]*\| Trouble codes \(03, 07\) \| OK: 1 stored/],
  ]) {
    const text = await check(adapterCalled('ELM327 v2.1', [command]));
    assert.match(text, new RegExp(`\\n- Adapter: ELM327 v2\\.1\\n- About this adapter: Version 2\\.1 .*\\n- Commands that it did not know: ${command}\\n`));
    assert.match(text, expected);
    assert.doesNotMatch(text, /Adapter: no answer|adapter did not answer/);
  }
  // In front of the name, the answer to an earlier program can arrive late, with the number of the car (made up).
  const late = '014\r0:490201314847\r1:43464332463536\r2:47413030303034\r3:32000000000000\r\r';
  for (const [name, shown] of [[`${late}ELM327 v2.1`, 'ELM327 v2.1'], [`${late.replaceAll('\r', '~')}OBDII 88:1B:99:0A:1B:2C`, '014~<data>~.*OBDII <device>']]) {
    const text = await check(adapterCalled(name, ['ATSP0']));
    assert.match(text, new RegExp(`\n- Adapter: ${shown}\n`));
    assert.doesNotMatch(text, /3148|4346|4741|1B.?99/);
  }
});
