import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Elm327 } from '../dist/elm327.js';
import { protocolNumber } from '../dist/mode09.js';
import { buildServer } from '../dist/server.js';
import { isName, StreamTransport } from '../dist/transport.js';

// Adapters that differ from the ELM327 data sheet. Simulated only: this does not show that a real one works.
const CAR = {
  '0101': '41018307E504', '03': '4303042001710300', '07': '4700', '0A': '4A010420', '04': '44', '0105': '41057B', '010C': '410C1AF8',
  '0902': '4902013148474643324635364741303030303432', // 1HGFC2F56GA000042, fictional test data
  '0900': '490000400000', '090A': '490A0145434D002D456E67696E65436F6E74726F6C0000',
  '020200': '4202000420', '020C00': '420C001AF8',
};

/**
 * An adapter on a CAN car, behind the real buffer. Its settings change how it prints an answer; `text` changes what is printed.
 * Every answer takes `delay` ms, and `secondPrompt` prints an empty answer shortly after the name.
 */
class Adapter extends StreamTransport {
  sent = [];
  constructor({ unknown = [], text = out => out, delay = 0, secondPrompt = false, ...settings } = {}) {
    super();
    Object.assign(this, { unknown, text, delay, secondPrompt, settings: { E: true, L: false, S: true, H: false, ...settings } });
  }
  describe() { return 'tcp:192.168.0.10:35000'; }
  async open() { this.beginOpen(); }
  async close() { this.endConnection(); }
  write(data) {
    const command = data.slice(0, -1);
    this.sent.push(command);
    const end = this.settings.L ? '\r\n' : '\r';
    const echo = this.settings.E ? command + end : '';
    const out = `${echo}${this.answer(command).join(end)}${end}${end}>`;
    const print = () => this.onData(this.text(out));
    if (this.delay) setTimeout(print, this.delay); else setImmediate(print);
    if (this.secondPrompt && command === 'ATZ') setTimeout(() => this.onData('\r>'), this.delay + 10);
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
    for (const [name, args] of [['connection_status'], ['read_dtcs'], ['read_permanent_dtcs'], ['read_freeze_frame'], ['read_live_data', { pids: ['rpm', 'coolant_temp', 'maf'] }], ['read_vin'], ['read_ecu_info'], ['clear_dtcs', { confirm: true }]]) {
      told[name] = JSON.parse((await client.callTool({ name, arguments: args ?? {} })).content[0].text);
    }
    return { ...told, sent: adapter.sent };
  } finally { await client.close(); await server.close(); }
}

test('echo, line feeds and spaces make no difference, also if the adapter does not know how to turn them off', async t => {
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { delete process.env.OBD2MCP_ENABLE_CLEAR; });
  const wanted = await results(new Adapter());
  assert.deepEqual([wanted.read_dtcs.stored_dtcs, wanted.read_dtcs.pending_dtcs, wanted.read_permanent_dtcs.permanent_dtcs], [['P0420', 'P0171', 'P0300'], [], ['P0420']]);
  assert.deepEqual([wanted.read_live_data.live_data.rpm.value, wanted.read_vin.vin, wanted.read_ecu_info.modules[0].name], [1726, '1HGFC2F56GA000042', 'ECM-EngineControl']);
  assert.deepEqual([wanted.clear_dtcs.cleared, wanted.sent.filter(command => command === '04').length], [true, 1]);
  assert.deepEqual(wanted.read_freeze_frame.freeze_frame, { dtc: 'P0420', conditions: { rpm: { value: 1726, unit: 'rpm' } } }, 'what the car does not have is left out');
  await Promise.all(Object.entries({
    'ATS0 is not known, as before ELM327 v1.3': { unknown: ['ATS0'] },
    'ATE0 is not known': { unknown: ['ATE0'] },
    'ATL0 is not known, and line feeds are on': { unknown: ['ATL0'], L: true },
    'none of the three is known': { unknown: ['ATE0', 'ATL0', 'ATS0'], L: true },
    'the echo of ATE0 and OK are one line': { text: out => out.replace('ATE0\r', 'ATE0') },
    'no data is one word': { text: out => out.replace('NO DATA', 'NODATA') },
  }).map(async ([what, quirk]) => assert.deepEqual(await results(new Adapter(quirk)), wanted, what)));
});

test('messages of the adapter without their spaces are the same messages, and none of them is its name', async () => {
  for (const text of ['UNABLE TO CONNECT', 'CAN ERROR', 'BUS INIT:...ERROR', 'BUS ERROR', 'BUS BUSY', 'FB ERROR', 'STOPPED', '<DATA ERROR', '<RX ERROR', 'NO DATA', 'BUFFER FULL', 'LV RESET', 'ACT ALERT', 'LP ALERT']) {
    for (const printed of [text, text.replaceAll(' ', '')]) assert.equal(isName(`${printed}\r\r`), false, printed);
  }
  for (const text of ['UNABLE TO CONNECT', 'CAN ERROR', 'BUS INIT:...ERROR', 'BUS ERROR', 'BUS BUSY', 'FB ERROR', '41057B<DATA ERROR']) {
    const adapter = new Adapter({ text: out => out.replace(/^0105[^]*/, `${text.replaceAll(' ', '')}\r\r>`), unknown: ['ATE0'] });
    const elm = new Elm327(adapter);
    await assert.rejects(elm.obd('0105', '4105'), new Error(`Adapter error for "0105": ${text}`));
    await elm.close();
  }
});

/** On an older car with one module, whose lines are not filled up with zeros unless a test says so. */
class OnOlderCar extends Adapter {
  codes = { '0101': '41018107E504', '03': '430171', '07': '4701330300' };
  answer(command) {
    const line = this.codes[command];
    if (!line || !this.settings.H) return line ? [line] : super.answer(command.startsWith('AT') ? command : 'nothing');
    const sum = `486B10${line}`.match(/../g).reduce((total, byte) => total + parseInt(byte, 16), 0) & 0xff;
    return [`486B10${line}${sum.toString(16).padStart(2, '0')}`.toUpperCase()];
  }
}

/** The codes that read_dtcs shows, and what was sent for them. */
const read = async adapter => {
  const elm = new Elm327(adapter);
  const server = buildServer(elm, false, { reportDir: null });
  const client = new Client({ name: 'clones-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const { error, stored_dtcs, pending_dtcs } = JSON.parse((await client.callTool({ name: 'read_dtcs', arguments: {} })).content[0].text);
    return { codes: [stored_dtcs, pending_dtcs], error, sent: adapter.sent.slice(adapter.sent.indexOf('0101')) };
  } finally { await client.close(); await server.close(); }
};

test('an adapter that does not tell the protocol: a list that is only clear with it is read once more, with headers', async () => {
  const empty = { '0101': '41018107E504', '03': '430104200000' }; // one code and an empty place, on CAN
  const known = { ...CAR };
  try {
    for (const quirk of [{ unknown: ['ATDPN'] }, { text: out => out.replace(/^(ATDPN\r)?A6/, 'A0') }]) {
      assert.deepEqual(await read(new OnOlderCar(quirk)), { codes: [['P0171'], ['P0133', 'P0300']], error: undefined, sent: ['0101', '03', 'ATDPN', 'ATH1', '03', 'ATH0', '07', 'ATDPN', 'ATH1', '07', 'ATH0'] });
      Object.assign(CAR, empty);
      // The list is longer than its count says, so it is read twice.
      assert.deepEqual(await read(new Adapter(quirk)), { codes: [['P0420'], []], error: undefined, sent: ['0101', '03', '03', 'ATDPN', 'ATH1', '03', 'ATH0', '07'] });
      // Two codes need no such help, so nothing more is sent than before.
      CAR['03'] = '430204200171';
      CAR['0101'] = '41018207E504';
      assert.deepEqual(await read(new Adapter(quirk)), { codes: [['P0420', 'P0171'], []], error: undefined, sent: ['0101', '03', 'ATDPN', '07'] });
      Object.assign(CAR, known);
    }
    // Without headers as well, it stays an error. So does a second read that fails or is damaged.
    Object.assign(CAR, empty);
    assert.match((await read(new Adapter({ unknown: ['ATDPN', 'ATH1'] }))).error, /^Incomplete DTC response/);
    for (const second of ['NO DATA', 'BUS ERROR', '7E8 06 43 01 04 20 00', '7E8 07 43 01 04 20 00 00 00\r7E9 02 43 00 AA AA AA AA AA']) {
      for (const list of [empty['03'], '43010420000000']) {
        CAR['03'] = list;
        const { error, codes } = await read(new Adapter({ unknown: ['ATDPN'], text: out => out.replace(/^(03\r)?7E8[^>]*/, `${second}\r\r`) }));
        assert.match(error ?? '', /^Incomplete response to "03": the list is not clear, and a second read (?:failed|did not match) \(/, `${list}, then ${second}: ${codes}`);
      }
    }
  } finally { Object.assign(CAR, known); }
});

test('a list that the car fills up with zeros is P0420 on CAN, but P0104 and P2000 on an older car: the protocol or an address decides', async () => {
  const filled = (code, count = 1) => ({ '0101': `41018${count}07E504`, '03': `43${code}`.padEnd(14, '0'), '07': '47000000000000' });
  const known = { ...CAR };
  Object.assign(CAR, filled('010420'));
  try {
    for (const [unknown, asked, codes, onOlder = asked] of [
      // Such a list does not fit a car with CAN, so there the address has to confirm what the adapter says.
      [[], ['ATDPN', 'ATH1', '03', 'ATH0'], ['P0420'], ['ATDPN']],
      [['ATDPN'], ['ATDPN', 'ATH1', '03', 'ATH0'], ['P0420']],
      // Nothing tells it: read as before, because on an older car every single code from P0100 to P02FF looks like this.
      [['ATDPN', 'ATH1'], ['ATDPN', 'ATH1', 'ATH0'], ['P0104', 'P2000']],
    ]) {
      assert.deepEqual(await read(new Adapter({ unknown })), { codes: [codes, []], error: undefined, sent: ['0101', '03', ...asked, '07'] });
      const sent = ['0101', '03', ...onOlder, '07'];
      const older = list => read(Object.assign(new OnOlderCar({ unknown, text: out => out.replace(/^(ATDPN\r)?A6/, 'A3') }), { codes: list }));
      assert.deepEqual(await older(filled('0171')), { codes: [['P0171'], []], error: undefined, sent });
      assert.deepEqual(await older(filled('010420', 2)), { codes: [['P0104', 'P2000'], []], error: undefined, sent });
    }
  } finally { Object.assign(CAR, known); }
});

test('an adapter that names the wrong kind of protocol does not turn codes into others, or into an error', async () => {
  // P0171 as the only code of an older car is P7100 with CAN.
  for (const [list, codes] of [['430171', ['P0171']], ['4301710174', ['P0171', 'P0174']], ['430299', ['P0299']]]) {
    const status = `41018${codes.length}07E504`, car = new OnOlderCar(); // it says A6
    car.codes = { '0101': status, '03': list.padEnd(14, '0'), '07': '47000000000000' };
    const { codes: shown, error } = await read(car);
    assert.deepEqual([shown, error], [[codes, []], undefined], list);
  }
  const known = { ...CAR };
  Object.assign(CAR, { '0101': '41018207E504', '03': '430204200171' });
  try {
    const { codes, error } = await read(new Adapter({ text: out => out.replace(/^(ATDPN\r)?A6/, 'A3') }));
    assert.deepEqual([codes, error], [[['P0420', 'P0171'], []], undefined]);
  } finally { Object.assign(CAR, known); }
});

test('an adapter that prints a second prompt and does not know ATRV or ATE0 does not start one answer behind', async () => {
  // The second prompt is taken for the answer to ATRV, and the "?" to ATRV for the answer to ATE0.
  for (const unknown of [['ATRV'], ['ATRV', 'ATE0']]) {
    const elm = new Elm327(new Adapter({ unknown, delay: 40, secondPrompt: true }));
    await elm.init();
    assert.deepEqual([await elm.at('ATI'), await elm.obd('010C', '410C'), await elm.obd('0105', '4105')], ['OK', [0x1a, 0xf8], [0x7b]], String(unknown));
    await elm.close();
  }
});

test('with a NUL byte in every answer the adapter starts, and values of known length are read; anything else is an error', async t => {
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { delete process.env.OBD2MCP_ENABLE_CLEAR; });
  for (const text of [out => `\0${out}`, out => out.replaceAll('\r', '\r\0')]) {
    const told = await results(new Adapter({ text }));
    assert.deepEqual([told.connection_status.connected, told.connection_status.battery_voltage], [true, null]);
    assert.deepEqual([told.read_live_data.live_data.rpm.value, told.read_vin.vin], [1726, '1HGFC2F56GA000042']);
    for (const name of ['read_dtcs', 'read_permanent_dtcs', 'clear_dtcs']) assert.match(told[name].error, /^Incomplete response to "\w+": a part of the answer may be missing \(NUL byte\)$/, name);
  }
});

test('a NUL byte can stand for lost characters or a whole lost line', async () => {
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
  await assert.rejects(elm.withHeaders(send => { adapter.text = lost(9, 0); return send('090A').finally(() => { adapter.text = out => out; }); }), /^Error: Incomplete response to "090A"/);
  // Without this, 4A010420 that lost four of its characters is 4A00: no codes.
  for (let count = 1; count <= 6; count++) for (let at = 0; at + count <= '4A010420'.length; at++) assert.match(String(await read('0A', '4A', lost(at, count))), /response to "0A"/, `${count} at ${at}`);
  // A second control module had a code, had the warning light on, or refused to clear: its whole line is lost.
  for (const [command, prefix, line] of [['0A', '4A', '4A00'], ['07', '47', '4700'], ['0101', '4101', '41010007E504'], ['04', '44', '44']]) {
    for (const rest of [`${line}\r\0\r\r>`, `\0\r${line}\r\r>`, `\0${line}\r\r>`, `${line}\0\r\r>`]) assert.match(String(await read(command, prefix, out => (adapter.sent.at(-1).startsWith('ATH') ? out : rest))), new RegExp(`^Incomplete response to "${command}"`), JSON.stringify(rest));
  }
  // The adapter's own values: 14V is not the voltage, and A is not the protocol.
  adapter.text = lost(1, 2);
  assert.equal(await elm.at('ATRV'), '14V (NUL byte)');
  adapter.text = lost(1, 1);
  assert.equal(protocolNumber([await elm.at('ATDPN')]), null);
  adapter.text = out => out;
  assert.equal(protocolNumber(await elm.withHeaders(send => { adapter.text = lost(1, 1); return send('ATDPN').finally(() => { adapter.text = out => out; }); })), null);
  await elm.close();
});
