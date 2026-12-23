import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Elm327 } from '../dist/elm327.js';
import { buildServer } from '../dist/server.js';
import { StreamTransport } from '../dist/transport.js';

// Adapters that differ from the ELM327 data sheet. Simulated only: this does not show that a real one works.
const CAR = {
  '0101': '41018307E504', '03': '4303042001710300', '07': '4700', '0A': '4A010420', '04': '44', '0105': '41057B', '010C': '410C1AF8',
  '0902': '4902013148474643324635364741303030303432', // 1HGFC2F56GA000042, fictional test data
  '0900': '490000400000', '090A': '490A0145434D002D456E67696E65436F6E74726F6C0000',
};

/** An adapter on a CAN car, behind the real buffer. Its settings change how it prints an answer; `text` changes what is printed. */
class Adapter extends StreamTransport {
  sent = [];
  constructor({ unknown = [], text = out => out, ...settings } = {}) {
    super();
    Object.assign(this, { unknown, text, settings: { E: true, L: false, S: true, H: false, ...settings } });
  }
  describe() { return 'tcp:192.168.0.10:35000'; }
  async open() { this.beginOpen(); }
  async close() { this.endConnection(); }
  write(data) {
    const command = data.slice(0, -1);
    this.sent.push(command);
    const end = this.settings.L ? '\r\n' : '\r';
    const echo = this.settings.E ? command + end : '';
    setImmediate(() => this.onData(this.text(`${echo}${this.answer(command).join(end)}${end}${end}>`)));
  }
  answer(command) {
    if (this.unknown.includes(command)) return ['?'];
    const [, setting, value] = /^AT([ELSH])([01])$/.exec(command) ?? [];
    if (setting) this.settings[setting] = value === '1';
    if (command.startsWith('AT')) return { ATZ: ['', '', 'ELM327 v1.2'], ATRV: ['12.4V'], ATDPN: ['A6'] }[command] ?? ['OK'];
    const payload = CAR[command];
    if (!payload) return ['NO DATA'];
    const space = this.settings.S ? ' ' : '';
    const print = hex => hex.toUpperCase().replace(/../g, `$&${space}`);
    const length = payload.length / 2;
    const rows = length > 7 ? [payload.slice(0, 12), ...payload.slice(12).match(/.{1,14}/g)] : null;
    if (this.settings.H) {
      const frames = rows?.map((row, i) => (i ? `2${i}` : `10${length.toString(16).padStart(2, '0')}`) + row) ?? [`0${length}${payload}`];
      return frames.map(frame => `7E8${space}${print(frame.padEnd(16, 'A'))}`);
    }
    return rows ? [length.toString(16).toUpperCase().padStart(3, '0'), ...rows.map((row, i) => `${i}:${space}${print(i ? row.padEnd(14, 'A') : row)}`)] : [print(payload)];
  }
}

/** What the tools tell about the car, and everything that was sent. */
async function results(adapter) {
  const server = buildServer(new Elm327(adapter), false, { reportDir: null });
  const client = new Client({ name: 'clones-test', version: '1' }, { capabilities: { elicitation: { form: {} } } });
  client.setRequestHandler(ElicitRequestSchema, async () => ({ action: 'accept', content: { approve: true } }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const told = {};
    for (const [name, args] of [['connection_status'], ['read_dtcs'], ['read_permanent_dtcs'], ['read_live_data', { pids: ['rpm', 'coolant_temp', 'maf'] }], ['read_vin'], ['read_ecu_info'], ['clear_dtcs', { confirm: true }]]) {
      told[name] = JSON.parse((await client.callTool({ name, arguments: args ?? {} })).content[0].text);
    }
    return { ...told, sent: adapter.sent };
  } finally { await client.close(); await server.close(); }
}

test('echo, line feeds, spaces and NUL bytes make no difference, also if the adapter does not know how to turn them off', async t => {
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { delete process.env.OBD2MCP_ENABLE_CLEAR; });
  const wanted = await results(new Adapter());
  assert.deepEqual([wanted.read_dtcs.stored_dtcs, wanted.read_dtcs.pending_dtcs, wanted.read_permanent_dtcs.permanent_dtcs], [['P0420', 'P0171', 'P0300'], [], ['P0420']]);
  assert.deepEqual([wanted.read_live_data.live_data.rpm.value, wanted.read_vin.vin, wanted.read_ecu_info.modules[0].name], [1726, '1HGFC2F56GA000042', 'ECM-EngineControl']);
  assert.deepEqual([wanted.clear_dtcs.cleared, wanted.sent.filter(command => command === '04').length], [true, 1]);
  await Promise.all(Object.entries({
    'ATS0 is not known, as before ELM327 v1.3': { unknown: ['ATS0'] },
    'ATE0 is not known': { unknown: ['ATE0'] },
    'ATL0 is not known, and line feeds are on': { unknown: ['ATL0'], L: true },
    'none of the three is known': { unknown: ['ATE0', 'ATL0', 'ATS0'], L: true },
    'the echo of ATE0 and OK are one line': { text: out => out.replace('ATE0\r', 'ATE0') },
    'a NUL byte in front of every answer': { text: out => `\0${out}` },
    'a NUL byte behind every line end': { text: out => out.replaceAll('\r', '\r\0') },
  }).map(async ([what, quirk]) => assert.deepEqual(await results(new Adapter(quirk)), wanted, what)));
});

test('a NUL byte within a line: a value of known length is read, a list is an error, because characters may be missing there', async () => {
  const adapter = new Adapter();
  const elm = new Elm327(adapter);
  await elm.init();
  const read = async (command, prefix, text) => {
    adapter.text = text;
    return elm.obd(command, prefix).catch(err => err.message);
  };
  const lost = (at, count) => out => `${out.slice(0, at)}\0${out.slice(at + count)}`;
  for (let at = 0; at <= '410C1AF8\r\r'.length; at++) assert.deepEqual(await read('010C', '410C', lost(at, 0)), [0x1a, 0xf8], `at ${at}`);
  assert.match(await read('010C', '410C', lost(4, 1)), /^Unexpected response to "010C"/);
  assert.equal(Buffer.from((await read('0902', '4902', lost('014\r0:4902'.length, 0))).slice(1)).toString(), '1HGFC2F56GA000042');
  for (const at of [0, 5, 6]) assert.deepEqual(await read('07', '47', lost(at, 0)), [0], `at ${at}`);
  for (const at of [1, 2, 3, 4]) assert.match(await read('07', '47', lost(at, 0)), /^Incomplete response to "07"/, `at ${at}`);
  assert.match(await read('04', '44', lost(1, 0)), /^Incomplete response to "04"/);
  await assert.rejects(elm.withHeaders(send => { adapter.text = lost(9, 0); return send('090A').finally(() => { adapter.text = out => out; }); }), /^Error: Incomplete response to "090A"/);
  // Without this, 4A010420 that lost four of its characters is 4A00: no codes.
  for (let count = 1; count <= 6; count++) for (let at = 0; at + count <= '4A010420'.length; at++) assert.match(String(await read('0A', '4A', lost(at, count))), /response to "0A"/, `${count} at ${at}`);
  await elm.close();
});
