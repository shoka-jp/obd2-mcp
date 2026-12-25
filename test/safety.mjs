import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { Elm327, NoDataError } from '../dist/elm327.js';
import { errorHint } from '../dist/hints.js';
import { TcpTransport } from '../dist/transport.js';
import { buildServer } from '../dist/server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema, ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { parseDtcPayload } from '../dist/dtc.js';
import { MockTransport } from '../dist/mock.js';
import { renderReport } from '../dist/report-text.js';

function adapter(responses = {}) {
  let opens = 0;
  const sent = [];
  return {
    get opens() { return opens; },
    sent,
    describe: () => 'test adapter',
    open: async () => { opens++; await new Promise(resolve => setTimeout(resolve, 5)); },
    close: async () => {},
    sendRaw: async command => {
      sent.push(command);
      return responses[command] ?? (command === 'ATZ' ? 'ELM327' : 'OK');
    },
  };
}

/** The requests that went to the vehicle, without the adapter's own AT commands. */
const requests = car => car.sent.filter(command => !command.startsWith('AT'));

async function clientFor(responses, mock = false, approval) {
  const elm = new Elm327('sendRaw' in responses ? responses : adapter(responses));
  const server = buildServer(elm, mock);
  const client = new Client({ name: 'test', version: '1' }, approval === undefined ? {} : { capabilities: { elicitation: { form: {} } } });
  if (approval !== undefined) client.setRequestHandler(ElicitRequestSchema, async () => approval);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
}

test('initialization is shared by concurrent calls', async () => {
  const transport = adapter({ ATI: 'ELM327', ATRV: '12V' });
  const elm = new Elm327(transport);
  await Promise.all([elm.at('ATI'), elm.at('ATRV')]);
  assert.equal(transport.opens, 1);
});

test('rejects multiple ECU replies instead of concatenating data', async () => {
  const elm = new Elm327(adapter({ '03': '43 01 04 20\r43 01 01 33\r' }));
  await assert.rejects(elm.obd('03', '43'), /Ambiguous/);
});

test('rejects truncated or ambiguous counted DTC data', () => {
  assert.throws(() => parseDtcPayload([2, 4, 32]), /Incomplete/);
  assert.throws(() => parseDtcPayload([1, 4, 32, 67, 1, 1, 51]), /Ambiguous/);
  assert.deepEqual(parseDtcPayload([1, 4, 32, 0, 0], true), ['P0420']);
});

test('a start needs headers off and the automatic protocol, but not echo, line feeds and spaces off', async () => {
  const start = answers => new Elm327(adapter({ ATI: 'ELM327', ...answers })).at('ATI');
  for (const command of ['ATH0', 'ATSP0']) await assert.rejects(start({ [command]: '?' }), new RegExp(`Adapter rejected ${command}: \\?$`));
  for (const command of ['ATE0', 'ATL0', 'ATS0']) {
    assert.equal(await start({ [command]: '?' }), 'ELM327');
    // Not an answer to this command: the answers are out of step.
    for (const answer of ['12.4V', '']) await assert.rejects(start({ [command]: answer }), new RegExp(`Adapter rejected ${command}: ${answer}$`));
  }
});

test('rejects invalid or incomplete ISO-TP frames', async () => {
  for (const response of ['014\r0: 49 02 01 31\r', '004\r0: 49 02\r2: 01 31\r', '004\r0: 49 02\r0: 01 31\r']) {
    const elm = new Elm327(adapter({ '0902': response }));
    await assert.rejects(elm.obd('0902', '4902'));
  }
});

// A trouble-code answer as an adapter prints it: whole CAN frames, "0:" with 6 bytes and then 7 each, the last one
// filled up. The frame number is one hex digit. Up to two codes fit into a single line.
const manyCodes = n => Array.from({ length: n }, (_, i) => `P${String(301 + i).padStart(4, '0')}`);
function codeRows(prefix, codes, filler) {
  const bytes = [prefix, codes.length.toString(16).padStart(2, '0'), ...codes.flatMap(c => [c.slice(1, 3), c.slice(3)])];
  const rows = [bytes.slice(0, 6)];
  for (let i = 6; i < bytes.length; i += 7) rows.push(bytes.slice(i, i + 7));
  while (filler && rows.at(-1).length < 7) rows.at(-1).push(filler);
  return { length: bytes.length.toString(16).toUpperCase().padStart(3, '0'), rows };
}
const printed = ({ length, rows }) => `${length}\r` + rows.map((r, i) => `${(i % 16).toString(16).toUpperCase()}: ${r.join(' ')}\r`).join('');

test('reads three and more trouble codes from whole CAN frames with filler', async () => {
  for (const filler of ['00', 'AA', '55', 'FF', null]) {
    for (const n of [...Array.from({ length: 18 }, (_, i) => i + 3), 55, 60, 100]) {
      const codes = manyCodes(n);
      const { client, server } = await clientFor({
        '03': printed(codeRows('43', codes, filler)), '07': printed(codeRows('47', codes, filler)), '0A': printed(codeRows('4A', codes, filler)),
        '0101': `41 01 ${(0x80 + n).toString(16)} 07 65 04`,
      });
      try {
        const label = `${n} codes, filler ${filler}`;
        const read = await client.callTool({ name: 'read_dtcs', arguments: {} });
        assert.notEqual(read.isError, true, `${label}: ${read.content[0].text}`);
        assert.deepEqual(JSON.parse(read.content[0].text).stored_dtcs, codes, label);
        assert.deepEqual(JSON.parse(read.content[0].text).pending_dtcs, codes, label);
        const permanent = await client.callTool({ name: 'read_permanent_dtcs', arguments: {} });
        assert.deepEqual(JSON.parse(permanent.content[0].text).permanent_dtcs, codes, label);
      } finally { await client.close(); await server.close(); }
    }
  }
});

test('filler does not make up for data that was lost on the way', async () => {
  const read = answer => new Elm327(adapter({ '03': answer })).obd('03', '43');
  for (const n of [3, 6, 8, 9, 12]) {
    const { length, rows } = codeRows('43', manyCodes(n), '00');
    for (let row = 0; row < rows.length; row++) {
      const text = rows[row].join('');
      for (const lost of [1, 2, 3, 4]) { // characters
        const damaged = rows.map((r, i) => `${i}: ${i === row ? text.slice(0, -lost) : r.join('')}\r`).join('');
        const used = parseInt(length, 16) - (row === 0 ? 0 : 6 + (row - 1) * 7);
        // The last line may stop exactly where the message ends: that is an adapter without filler, and nothing is lost.
        if (row === rows.length - 1 && text.length - lost === used * 2) assert.equal((await read(`${length}\r${damaged}`)).length, 2 * n + 1);
        else await assert.rejects(read(`${length}\r${damaged}`), /Incomplete multi-frame/, `${n} codes, line ${row}, ${lost} characters lost`);
      }
    }
  }
  // Six codes whose second line lost its last byte: read as P0600 instead of P0306 if only the total length is checked.
  await assert.rejects(read('00E\r0: 43 06 03 01 03 02\r1: 03 03 03 04 03 05\r2: 06 00 00 00 00 00 00\r'), /Incomplete multi-frame/);
  // A line is missing, or there is one more than the length needs.
  await assert.rejects(read('00E\r0: 43 06 01 33 01 34\r1: 01 35 01 36 01 37 01\r'), /Incomplete multi-frame/);
  await assert.rejects(read('006\r0: 43 02 01 33 01 34\r1: 01 35 00 00 00 00 00\r'), /Incomplete multi-frame/);
});

/** An adapter whose answers to a request come one after the other; the last one stays. */
const inTurn = (command, ...answers) => adapter({ get [command]() { return answers.length > 1 ? answers.shift() : answers[0]; } });

test('a frame that lost as many bytes as it had filler ends right where the list ends, so it is read once more', async () => {
  const read = async (...answers) => {
    const car = inTurn('03', ...answers);
    return [parseDtcPayload(await new Elm327(car).obd('03', '43')), requests(car).length];
  };
  for (let n = 3; n <= 19; n++) {
    const codes = manyCodes(n);
    const { length, rows } = codeRows('43', codes, 'AA');
    const whole = printed({ length, rows });
    assert.deepEqual(await read(whole), [codes, 1], `${n} codes: nothing is missing, so nothing is asked twice`);
    const filler = rows.at(-1).filter(byte => byte === 'AA').length;
    const without = at => printed({ length, rows: [...rows.slice(0, -1), rows.at(-1).filter((_, k) => k < at || k >= at + filler)] });
    for (let at = 0; filler > 0 && at + filler <= 7; at++) assert.deepEqual(await read(without(at), whole), [codes, 2], `${n} codes, ${filler} bytes lost at ${at}`);
  }
  // Five codes have one byte of filler. A second answer is no proof if it is missing, damaged as well, or differs elsewhere.
  const [first, second, whole] = ['01 71 03 01 04 55', '01 03 01 04 55 AA', '01 71 03 01 04 55 AA'].map(last => `00C\r0: 43 05 04 20 01 33\r1: ${last}\r`);
  assert.deepEqual((await read(whole))[0], ['P0420', 'P0133', 'P0171', 'P0301', 'P0455']);
  for (const again of [second, 'NO DATA\r', '43 00\r', whole.replace('04 20', '04 30')]) await assert.rejects(read(second.replace('AA', '00'), again), /^Error: Incomplete response to "03": a line is not whole, and a second read did not match/, again);
  // An adapter or a car without filler gives the same answer again. That is asked once for each connection.
  const car = adapter({ '03': first, '07': first.replace('43', '47'), '0A': first.replace('43', '4A') });
  const elm = new Elm327(car);
  for (let i = 0; i < 2; i++) {
    for (const [command, prefix] of [['03', '43'], ['07', '47'], ['0A', '4A']]) assert.equal((await elm.obd(command, prefix)).length, 11);
    await elm.reconnect();
  }
  assert.deepEqual(requests(car), ['03', '03', '07', '0A', '03', '03', '07', '0A']);
});

test('the simulated adapter prints whole CAN frames like a real one', async () => {
  const mock = new MockTransport();
  await mock.open();
  const sizes = answer => answer.split('\r').filter(Boolean).map(r => (r.includes(':') ? r.replace(/^.*: /, '').split(' ').length : r));
  assert.deepEqual(sizes(await mock.sendRaw('0902')), ['014', 6, 7, 7]);
  assert.deepEqual(sizes(mock.dtcResponse(0x43, manyCodes(4))), ['00A', 6, 7]);
  assert.equal(mock.dtcResponse(0x43, ['P0420']), '43 01 04 20\r');
  assert.equal(mock.dtcResponse(0x47, []), '47 00\r');
  await mock.close();
});

test('rejects a multi-frame response mixed with extra adapter data', async () => {
  for (const extra of ['49 02 01 31', 'UNEXPECTED ADAPTER TEXT']) {
    const elm = new Elm327(adapter({ '0902': `004\r0: 49 02\r1: 01 31\r${extra}\r` }));
    await assert.rejects(elm.obd('0902', '4902'), /Ambiguous/);
  }
});

test('rejects short status data and incomplete PID data', async () => {
  const { client, server } = await clientFor({ '0101': '41 01 80', '010C': '41 0C 1A' });
  try {
    const status = await client.callTool({ name: 'read_dtcs', arguments: {} });
    assert.equal(status.isError, true);
    assert.match(status.content[0].text, /Incomplete response/);
    const live = await client.callTool({ name: 'read_live_data', arguments: { pids: ['rpm'] } });
    assert.match(live.content[0].text, /Incomplete response/);
  } finally { await client.close(); await server.close(); }
});

test('does not report an empty code list when the vehicle reports a stored code', async () => {
  for (const [silence, empty] of [['NO DATA', 'NO DATA'], ['43 00 00 00 00 00 00', '47 00 00 00 00 00 00'], ['7F 03 11', '7F 07 11']]) {
    const { client, server } = await clientFor({ ATDPN: 'A3', '0101': '41 01 81 07 E5 04', '03': silence, '07': empty });
    try {
      const result = await client.callTool({ name: 'read_dtcs', arguments: {} });
      const { mil_on, dtc_count, stored_dtcs, stored_dtcs_incomplete, stored_dtcs_note } = JSON.parse(result.content[0].text);
      assert.deepEqual([mil_on, dtc_count, stored_dtcs, stored_dtcs_incomplete], [true, 1, null, []], silence);
      assert.match(stored_dtcs_note, /^The car counts 1 stored code \(0101\), but sent none \(03\), twice the same\. So stored_dtcs_incomplete is not the whole list\./);
    } finally { await client.close(); await server.close(); }
  }
});

test('NO DATA is reported as unavailable; only stored codes can be "none" then, when the protocol allows silence and the status of the car speaks for it', async () => {
  const counted = '41 01 00 07 65 04';
  for (const [label, answers, stored, explained] of [
    ['silent on ISO 9141-2', {}, [], true],
    ['silent on J1850', { ATDPN: 'A2' }, [], true],
    ['an empty list needs no explanation', { '03': '43 00 00 00 00 00 00' }, [], false],
    ['the light is on, so there should be a code', { '0101': '41 01 80 07 65 04' }, null, false],
    ['a status that may not be filled in', { '0101': '41 01 00 00 00 00' }, null, false],
    ['only a gearbox was heard, and it cannot speak for the engine', { '0101': '41 01 00 04 00 00' }, null, false],
    ['an engine that names only one monitor', { '0101': '41 01 00 01 00 00' }, [], true],
    ['the same with one of the third byte', { '0101': '41 01 00 00 01 00' }, [], true],
    ['a refusal is not silence', { '03': '7F 03 11' }, null, false],
    ['on KWP a car has to answer', { ATDPN: 'A5' }, null, false],
    ['on CAN a car has to answer', { ATDPN: 'A6' }, null, false],
    ['the adapter does not name the protocol', { ATDPN: '?' }, null, false],
  ]) {
    const { client, server } = await clientFor({ ATDPN: 'A3', '0101': counted, '03': 'NO DATA', '07': 'NO DATA', '0A': 'NO DATA', ...answers });
    try {
      const read = async name => JSON.parse((await client.callTool({ name, arguments: {} })).content[0].text);
      const codes = await read('read_dtcs');
      assert.deepEqual([codes.stored_dtcs, codes.pending_dtcs], [stored, null], label);
      assert.equal(/^The car sent no list of stored codes \(03\).* shows that there are none: its count is 0 and it does not turn the warning light on\.$/.test(codes.stored_dtcs_note), explained, label);
      assert.equal((await read('read_permanent_dtcs')).permanent_dtcs, null, label);
    } finally { await client.close(); await server.close(); }
  }
  // Without the count, and with a damaged list, nothing is known.
  for (const answers of [{ '0101': 'NO DATA', '03': 'NO DATA' }, { '0101': counted, '03': '43 01 7' }]) {
    const { client, server } = await clientFor({ ...answers, '07': 'NO DATA' });
    try {
      const result = await client.callTool({ name: 'read_dtcs', arguments: {} });
      assert.equal(result.isError, true);
      assert.doesNotMatch(result.content[0].text, /stored_dtcs/);
    } finally { await client.close(); await server.close(); }
  }
});

test('invalid adapter identification is not reported as connected', async () => {
  const { client, server } = await clientFor({ ATI: '?', ATRV: '12.5V' });
  try {
    const result = await client.callTool({ name: 'connection_status', arguments: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Invalid adapter/);
  } finally { await client.close(); await server.close(); }
});

test('unavailable voltage is distinct from adapter connection or vehicle communication', async () => {
  const { client, server } = await clientFor({ ATI: 'ELM327', ATRV: '?' });
  try {
    const result = await client.callTool({ name: 'connection_status', arguments: {} });
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.connected, true);
    assert.equal(data.battery_voltage, null);
    assert.equal(data.vehicle_communication, 'not_checked');
    assert.match(data.battery_voltage_note, /unavailable/);
  } finally { await client.close(); await server.close(); }
});

test('no PID data does not assert that the vehicle lacks support', async () => {
  const { client, server } = await clientFor({ '010C': 'NO DATA' });
  try {
    const result = await client.callTool({ name: 'read_live_data', arguments: { pids: ['rpm'] } });
    const data = JSON.parse(result.content[0].text);
    assert.match(data.live_data.rpm.error, /may be unsupported/);
    assert.match(data.live_data.rpm.error, /ignition may be off/);
  } finally { await client.close(); await server.close(); }
});

test('a value of the freeze frame that cannot be read costs only itself, and stays visible', async t => {
  const { client, server } = await clientFor({
    '0101': '41 01 81 07 65 04', '03': '43 01 04 20', '07': '47 00', '0A': '4A 00', '020200': '42 02 00 04 20', '020400': 'NO DATA', '020500': '42 05 00 7B',
    '020600': '42 06 00 80 7F 00', '020700': 'CAN ERROR', '020B00': '42 0B 00', '020C00': '42 0C 00 1A F8', '020D00': '42 0D 00 32\r42 0D 00 33',
  });
  t.after(async () => { await client.close(); await server.close(); });
  const report = JSON.parse((await client.callTool({ name: 'read_diagnostic_report', arguments: { pids: ['rpm'] } })).content[0].text);
  const { is_error, data } = report.sections.read_freeze_frame;
  assert.equal(is_error, false);
  const { dtc, conditions } = data.freeze_frame;
  assert.deepEqual([dtc, conditions.coolant_temp, conditions.rpm], ['P0420', { value: 83, unit: 'degC' }, { value: 1726, unit: 'rpm' }]);
  assert.deepEqual(Object.entries(conditions).filter(([, v]) => 'error' in v), [
    ['stft_b1', { error: 'Ambiguous response to "020600": expected 1 bytes, got 3' }],
    ['ltft_b1', { error: 'Adapter error for "020700": CAN ERROR' }],
    ['intake_map', { error: 'Incomplete response to "020B00": expected 1 bytes, got 0' }],
    ['vehicle_speed', { error: 'Ambiguous or invalid response to "020D00": 42 0D 00 32 | 42 0D 00 33' }],
  ]);
  assert.equal('engine_load' in conditions, false, 'the car did not store it');
  assert.match(data.hint, /could not exchange clean data/);
  for (const [lang, line] of [['en', '| Vehicle speed | Not read |'], ['ja', '| 車速 | 読み取れず |']]) assert.ok(renderReport(report, lang).includes(line), lang);
});

test('fuel trims with a second byte, for bank 3 or 4, are read; any other length stays an error', async t => {
  const { client, server } = await clientFor({
    '0100': '41 00 1F 80 00 00', '0106': '41 06 90 7F', '0107': '41 07 70', '0108': '41 08 80 80 80', '0104': '41 04 80 00', '020200': '42 02 00 01 71', '020600': '42 06 00 90 7F',
    ...Object.fromEntries(['04', '05', '07', '0B', '0C', '0D'].map(pid => [`02${pid}00`, 'NO DATA'])),
  });
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  const { live_data } = await call('read_live_data', { pids: ['stft_b1', 'ltft_b1', 'stft_b2', 'engine_load'] });
  assert.deepEqual([live_data.stft_b1, live_data.ltft_b1], [{ value: 12.5, unit: '%' }, { value: -12.5, unit: '%' }]);
  assert.deepEqual([live_data.stft_b2.error, live_data.engine_load.error], ['Ambiguous response to "0108": expected 1 bytes, got 3', 'Ambiguous response to "0104": expected 1 bytes, got 2']);
  assert.deepEqual((await call('read_freeze_frame')).freeze_frame.conditions, { stft_b1: { value: 12.5, unit: '%' } });
});

test('diesel readiness uses the diesel monitor meanings, never the petrol labels', async () => {
  // B: bit 3 diesel, misfire and components available; C: NMHC, NOx/SCR, boost, exhaust gas sensor, PM filter, EGR/VVT; D: PM filter and NOx/SCR incomplete.
  const { client, server } = await clientFor({ '0101': '41 01 81 0D EB 42' });
  try {
    const result = await client.callTool({ name: 'read_readiness', arguments: {} });
    assert.notEqual(result.isError, true);
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.engine_type, 'compression_ignition');
    assert.equal(data.mil_on, true);
    assert.deepEqual(data.readiness_monitors, {
      misfire: 'complete', fuel_system: 'not_supported', components: 'complete',
      nmhc_catalyst: 'complete', nox_scr: 'incomplete', boost_pressure: 'complete',
      exhaust_gas_sensor: 'complete', pm_filter: 'incomplete', egr_vvt_system: 'complete',
    });
    assert.deepEqual(data.incomplete_monitors, ['nox_scr', 'pm_filter']);
    for (const petrol of ['catalyst', 'evaporative_system', 'oxygen_sensor', 'secondary_air_system']) {
      assert.equal(petrol in data.readiness_monitors, false, petrol);
    }
  } finally { await client.close(); await server.close(); }
});

test('without the diesel bit, the engine is a petrol one only if the fuel or an ignition timing says so', async () => {
  // Diesels from before about 2007 do not set the bit: it was reserved. 0100 lists the ignition timing (PID 0E) in its second byte.
  const [timing, noTiming] = ['41 00 BE 1F B8 11', '41 00 98 3B 80 11'];
  for (const [label, answers, engine, asked] of [
    ['petrol', { '0151': '41 51 01' }, 'spark_ignition', false],
    ['hybrid with a petrol engine', { '0151': '41 51 11', '0100': noTiming }, 'spark_ignition', false],
    ['no fuel, but an ignition timing', { '0151': 'NO DATA', '0100': timing }, 'spark_ignition', true],
    ['a hybrid whose fuel is not named, with an ignition timing', { '0151': '41 51 14', '0100': timing }, 'spark_ignition', true],
    ['older diesel that reports its fuel', { '0151': '41 51 04', '0100': timing }, 'compression_ignition', false],
    ['older diesel', { '0151': 'NO DATA', '0100': noTiming }, null, true],
    ['electric', { '0151': '41 51 08', '0100': noTiming }, null, true],
    ['a fuel that is not in the table', { '0151': '41 51 FA', '0100': noTiming }, null, true],
    ['the list of PIDs cannot be read', { '0151': 'NO DATA', '0100': '41 00 BE 1F' }, null, true],
    ['no answer at all to it', { '0151': 'NO DATA', '0100': 'NO DATA' }, null, true],
  ]) {
    const car = adapter({ '0101': '41 01 00 07 E5 04', ...answers });
    const { client, server } = await clientFor(car);
    try {
      const data = JSON.parse((await client.callTool({ name: 'read_readiness', arguments: {} })).content[0].text);
      assert.equal(data.engine_type, engine, label);
      assert.equal(/^Nothing in the answers of this car shows.*diesel from before about 2007/.test(data.engine_type_note), engine === null, label);
      assert.equal(car.sent.filter(command => command === '0100').length, asked ? 2 : 1, `${label}: once to find the modules, and again only when the fuel does not settle it`);
      // The bit decides how the car names its monitors, whatever the engine is.
      assert.deepEqual([data.readiness_monitors.evaporative_system, data.supported_count, 'pm_filter' in data.readiness_monitors], ['incomplete', 8, false], label);
    } finally { await client.close(); await server.close(); }
  }
});

test('a petrol particulate filter: the monitor is explained, but only on a car that has it', async () => {
  for (const [answer, state, explained] of [['41 01 00 07 31 10', 'incomplete', true], ['41 01 00 07 31 00', 'complete', true], ['41 01 00 07 E5 00', 'not_supported', false], ['41 01 00 0D EB 00', undefined, false]]) {
    const { client, server } = await clientFor({ '0101': answer });
    try {
      const data = JSON.parse((await client.callTool({ name: 'read_readiness', arguments: {} })).content[0].text);
      assert.equal(data.readiness_monitors.ac_refrigerant, state);
      assert.equal(/is the particulate filter \(GPF\) of a petrol car/.test(data.ac_refrigerant_note), explained, answer);
    } finally { await client.close(); await server.close(); }
  }
});

test('invalid VIN is returned as an error', async () => {
  const { client, server } = await clientFor({ '0902': '49 02 01 41 42' });
  try {
    const result = await client.callTool({ name: 'read_vin', arguments: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Incomplete/);
  } finally { await client.close(); await server.close(); }
});

test('VIN reads reject extra, invalid, or conflicting data instead of constructing a VIN', async () => {
  const vin = Buffer.from('1HGFC2F56GA000042', 'ascii'); // fictional test data
  const responses = [
    [0x01, ...vin, 0x31], // extra printable byte would previously replace the first VIN character
    [0x01, 0x00, ...vin], // non-printable data would previously be silently removed
    [0x02, ...vin], // unsupported data-item count
    [0x01, ...vin.subarray(0, 8), 0x00, ...vin.subarray(9)],
  ];
  for (const bytes of responses) {
    const hex = [0x49, 0x02, ...bytes].map(byte => byte.toString(16).padStart(2, '0')).join(' ');
    const { client, server } = await clientFor({ '0902': hex });
    try {
      const result = await client.callTool({ name: 'read_vin', arguments: {} });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /VIN response/);
      assert.doesNotMatch(result.content[0].text, /1HGFC2F56GA000042/);
    } finally { await client.close(); await server.close(); }
  }
});

test('real adapter clearing is disabled by default', async () => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  delete process.env.OBD2MCP_ENABLE_CLEAR;
  const { client, server } = await clientFor({ '04': '44' });
  try {
    const result = await client.callTool({ name: 'clear_dtcs', arguments: { confirm: true } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /disabled/);
  } finally {
    if (old !== undefined) process.env.OBD2MCP_ENABLE_CLEAR = old;
    await client.close(); await server.close();
  }
});

test('real adapter clearing fails closed without client elicitation', async () => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  const { client, server } = await clientFor({ '04': '44' });
  try {
    const denied = await client.callTool({ name: 'clear_dtcs', arguments: { confirm: true } });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /client did not provide/);
  } finally {
    if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR;
    else process.env.OBD2MCP_ENABLE_CLEAR = old;
    await client.close(); await server.close();
  }
});

test('real adapter clearing requires explicit elicitation approval', async () => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  try {
    const ticked = { approve: true };
    for (const [approval, allowed] of [[{ action: 'decline' }, false], [{ action: 'decline', content: ticked }, false], [{ action: 'cancel', content: ticked }, false], [{ action: 'accept', content: { approve: false } }, false], [{ action: 'accept', content: ticked }, true]]) {
      const car = adapter({ '04': '44' });
      const { client, server } = await clientFor(car, false, approval);
      try {
        const result = await client.callTool({ name: 'clear_dtcs', arguments: { confirm: true } });
        assert.equal(result.isError === true, !allowed);
        assert.equal(car.sent.filter(command => command === '04').length, allowed ? 1 : 0); // what was sent counts, not only what is said
        if (allowed) assert.equal(JSON.parse(result.content[0].text).cleared, true);
      } finally { await client.close(); await server.close(); }
    }
  } finally {
    if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR;
    else process.env.OBD2MCP_ENABLE_CLEAR = old;
  }
});

test('an approval question that nobody answers in time clears nothing, and is not blamed on the app', async () => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  try {
    // After two minutes the SDK gives up with this error.
    for (const [code, says] of [[ErrorCode.RequestTimeout, /^Not cleared: the approval question was not answered within two minutes\. Ask the user/], [ErrorCode.InternalError, /^Not cleared: the MCP client did not provide a usable user confirmation/]]) {
      const car = adapter({ '04': '44' });
      const { client, server } = await clientFor(car, false, {});
      client.setRequestHandler(ElicitRequestSchema, async () => { throw new McpError(code, 'test'); });
      try {
        const result = await client.callTool({ name: 'clear_dtcs', arguments: { confirm: true } });
        assert.equal(result.isError, true);
        assert.match(JSON.parse(result.content[0].text).error, says);
        assert.deepEqual(car.sent, []);
      } finally { await client.close(); await server.close(); }
    }
  } finally {
    if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR;
    else process.env.OBD2MCP_ENABLE_CLEAR = old;
  }
});

// The app shows this question itself, so no AI can translate it or add what is missing.
test('the approval question is in the language that was asked for, and says what is lost', async () => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  try {
    const en = [/^Clear the trouble codes .*cannot be undone, and it does not repair anything\. The codes of all control modules that answer.* cleared together; you cannot choose one code or one module\. .*freeze frame.* erased too.*readiness monitors.* start over\. .*may fail an emissions inspection in some countries\. .*safely parked/, 'Approve clearing the trouble codes'];
    const ja = [/^接続中の車の故障コードを消しますか？消すと元に戻せず、消しても故障は直りません。応答する制御ユニット.*まとめて消え、コード1つやユニット1つだけを選んで消すことはできません。.*フリーズフレーム.*も消えます.*レディネスモニター.*最初からやり直し.*国によっては排出ガス検査に通らないことがあります。.*安全な場所に停め/, '故障コードの消去を承認する'];
    // There is no question in Spanish: such a call is refused, and nothing is asked.
    for (const [language, question] of [[{}, en], [{ language: 'en' }, en], [{ language: 'ja' }, ja], [{ language: 'es' }]]) {
      const asked = [], car = adapter({ '04': '44' });
      const { client, server } = await clientFor(car, false, {});
      client.setRequestHandler(ElicitRequestSchema, async ({ params }) => { asked.push(params); return { action: 'decline' }; });
      try {
        const result = await client.callTool({ name: 'clear_dtcs', arguments: { confirm: true, ...language } });
        assert.equal(result.isError, true);
        assert.deepEqual(car.sent, []);
        assert.equal(asked.length, question ? 1 : 0);
        if (!question) continue;
        const [message, title] = question;
        assert.match(result.content[0].text, /user approval was not granted/);
        assert.match(asked[0].message, message);
        assert.deepEqual(asked[0].requestedSchema, { type: 'object', properties: { approve: { type: 'boolean', title, default: false } }, required: ['approve'] });
      } finally { await client.close(); await server.close(); }
    }
  } finally {
    if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR;
    else process.env.OBD2MCP_ENABLE_CLEAR = old;
  }
});

test('mixed NO DATA and data replies are ambiguous', async () => {
  const elm = new Elm327(adapter({ '03': 'NO DATA\r43 01 04 20\r' }));
  await assert.rejects(elm.obd('03', '43'), /Ambiguous/);
});

test('adapter timeout prevents later commands using a stale response', async () => {
  const listener = net.createServer(socket => socket.on('data', () => {}));
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const t = new TcpTransport('127.0.0.1', listener.address().port);
  try {
    await t.open();
    await assert.rejects(t.sendRaw('010C', 20), /Timeout/);
    await assert.rejects(t.sendRaw('010D', 20), /unusable/);
  } finally { await t.close(); await new Promise(resolve => listener.close(resolve)); }
});

test('readiness adds the current drive cycle from PID 41 when the car answers it', async () => {
  // PID 41: B misfire/fuel/components enabled, none incomplete; C catalyst, O2, O2 heater, EGR enabled (EVAP not yet); D catalyst still running.
  const { client, server } = await clientFor({ '0101': '41 01 00 07 E5 04', '0141': '41 41 00 07 E1 01' });
  try {
    const data = JSON.parse((await client.callTool({ name: 'read_readiness', arguments: {} })).content[0].text);
    assert.equal(data.readiness_monitors.evaporative_system, 'incomplete');
    assert.deepEqual(data.this_drive_cycle.monitors, {
      misfire: 'complete', fuel_system: 'complete', components: 'complete',
      catalyst: 'incomplete', evaporative_system: 'not_enabled',
      oxygen_sensor: 'complete', oxygen_sensor_heater: 'complete', egr_system: 'complete',
    });
    assert.equal(data.this_drive_cycle.enabled_count, 7);
    assert.equal(data.this_drive_cycle.complete_count, 6);
    assert.deepEqual(data.this_drive_cycle.incomplete_monitors, ['catalyst']);
    assert.equal('this_drive_cycle_error' in data, false);
  } finally { await client.close(); await server.close(); }
});

test('readiness adds the fuel system status the vehicle reports, without guessing', async () => {
  const read = async responses => {
    const { client, server } = await clientFor({ '0101': '41 01 00 07 E5 04', '0141': 'NO DATA', '011C': 'NO DATA', '0151': 'NO DATA', ...responses });
    try {
      const result = await client.callTool({ name: 'read_readiness', arguments: {} });
      assert.notEqual(result.isError, true);
      return JSON.parse(result.content[0].text);
    } finally { await client.close(); await server.close(); }
  };
  // One fuel system in closed loop; the second byte 00 means there is no second system.
  assert.deepEqual((await read({ '0103': '41 03 02 00' })).fuel_system_status, {
    system_1: { code: 2, name: 'Closed loop: using oxygen sensor feedback' },
    system_2: null,
  });
  // Two systems; 0x03 has two bits set, which is not in the table, so it keeps its number without a name.
  assert.deepEqual((await read({ '0103': '41 03 01 03' })).fuel_system_status, {
    system_1: { code: 1, name: 'Open loop: engine not warm enough yet' },
    system_2: { code: 3, name: null },
  });
  // No answer, or an answer of the wrong length: unknown, and the rest of the result is still returned.
  for (const answer of ['NO DATA', '41 03 02', '41 03 02 00 00']) {
    const data = await read({ '0103': answer });
    assert.equal(data.fuel_system_status, null);
    assert.equal(data.supported_count, 8);
  }
});

test('readiness lists the oxygen sensor locations the vehicle reports, in the layout that answered', async () => {
  const read = async responses => {
    const { client, server } = await clientFor({ '0101': '41 01 00 07 E5 04', '0141': 'NO DATA', '011C': 'NO DATA', '0151': 'NO DATA', '0103': 'NO DATA', ...responses });
    try {
      const result = await client.callTool({ name: 'read_readiness', arguments: {} });
      assert.notEqual(result.isError, true);
      return JSON.parse(result.content[0].text);
    } finally { await client.close(); await server.close(); }
  };
  // PID 13: up to two banks of four sensors. 0x33 is sensors 1 and 2 on both banks.
  assert.deepEqual((await read({ '0113': '41 13 33', '011D': 'NO DATA' })).oxygen_sensors, { pid: '13', present: ['B1S1', 'B1S2', 'B2S1', 'B2S2'] });
  assert.deepEqual((await read({ '0113': '41 13 03', '011D': 'NO DATA' })).oxygen_sensors, { pid: '13', present: ['B1S1', 'B1S2'] });
  // PID 1D: up to four banks of two sensors, so the same byte 0x33 means something else.
  assert.deepEqual((await read({ '0113': 'NO DATA', '011D': '41 1D 33' })).oxygen_sensors, { pid: '1D', present: ['B1S1', 'B1S2', 'B3S1', 'B3S2'] });
  assert.deepEqual((await read({ '0113': 'NO DATA', '011D': '41 1D 0F' })).oxygen_sensors, { pid: '1D', present: ['B1S1', 'B1S2', 'B2S1', 'B2S2'] });
  // A wrong-length PID 13 answer is not trusted; PID 1D is still tried.
  assert.deepEqual((await read({ '0113': '41 13 03 00', '011D': '41 1D 01' })).oxygen_sensors, { pid: '1D', present: ['B1S1'] });
  // An answer with no bit set is reported as it is: no locations.
  assert.deepEqual((await read({ '0113': '41 13 00', '011D': 'NO DATA' })).oxygen_sensors, { pid: '13', present: [] });
  // Neither answers: unknown, and the rest of the result is still returned.
  const silent = await read({ '0113': 'NO DATA', '011D': 'NO DATA' });
  assert.equal(silent.oxygen_sensors, null);
  assert.equal(silent.supported_count, 8);
});

test('readiness adds the OBD standard and fuel type the vehicle reports, with unknown codes kept as numbers', async () => {
  const known = await clientFor({ '0101': '41 01 00 07 E5 04', '0141': 'NO DATA', '011C': '41 1C 0A', '0151': '41 51 11' });
  try {
    const data = JSON.parse((await known.client.callTool({ name: 'read_readiness', arguments: {} })).content[0].text);
    assert.deepEqual(data.obd_standard, { code: 10, name: 'JOBD (Japan)' });
    assert.deepEqual(data.fuel_type, { code: 17, name: 'Hybrid gasoline' });
  } finally { await known.client.close(); await known.server.close(); }
  // 0xFA is in neither table; fuel type 00 means "not available"; a two-byte answer is not trusted.
  const odd = await clientFor({ '0101': '41 01 00 07 E5 04', '0141': 'NO DATA', '011C': '41 1C FA', '0151': '41 51 00' });
  try {
    const data = JSON.parse((await odd.client.callTool({ name: 'read_readiness', arguments: {} })).content[0].text);
    assert.deepEqual(data.obd_standard, { code: 250, name: null });
    assert.equal(data.fuel_type, null);
  } finally { await odd.client.close(); await odd.server.close(); }
  const silent = await clientFor({ '0101': '41 01 00 07 E5 04', '0141': 'NO DATA', '011C': 'NO DATA', '0151': '41 51 01 02' });
  try {
    const result = await silent.client.callTool({ name: 'read_readiness', arguments: {} });
    assert.notEqual(result.isError, true);
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.obd_standard, null);
    assert.equal(data.fuel_type, null);
    assert.equal(data.supported_count, 8);
  } finally { await silent.client.close(); await silent.server.close(); }
});

test('a car without PID 41 still returns readiness, with the drive cycle unavailable', async () => {
  const { client, server } = await clientFor({ '0101': '41 01 00 07 E5 04', '0141': 'NO DATA' });
  try {
    const result = await client.callTool({ name: 'read_readiness', arguments: {} });
    assert.notEqual(result.isError, true);
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.supported_count, 8);
    assert.equal(data.this_drive_cycle, null);
    assert.match(data.this_drive_cycle_error, /PID 41/);
  } finally { await client.close(); await server.close(); }
});

test('status text before an answer is not an error, on its own line or joined to the answer', async () => {
  for (const status of [
    'SEARCHING...\r', 'BUS INIT: OK\r', 'BUS INIT: ...OK\r', 'SEARCHING...\rBUS INIT: ...OK\r', 'SEARCHING...BUS INIT: OK\r', 'SEARCHING...', 'BUS INIT: ...OK',
    'searching...\r', 'SEARCHING:\r', 'BUSINIT: OK\r', 'BUS INIT OK\r', 'Bus Init: ...ok\r',
  ]) {
    // Code lists and clearing accept no other text beside the answer, and one of them can be the first request.
    for (const [command, prefix, answer, bytes] of [['0100', '4100', '41 00 BE 3E B8 11', [0xbe, 0x3e, 0xb8, 0x11]], ['0A', '4A', '4A 00', [0]], ['04', '44', '44', []]]) {
      const read = response => new Elm327(adapter({ [command]: `${status}${response}\r\r` })).obd(command, prefix);
      assert.deepEqual(await read(answer), bytes, `${command} ${JSON.stringify(status)}`);
      await assert.rejects(read('NO DATA'), NoDataError, `${command} ${JSON.stringify(status)}`);
    }
  }
});

test('a failed or unfinished bus initialization stays an adapter error with its hint', async () => {
  for (const response of ['BUS INIT: ...ERROR', 'BUS INIT: ERROR', 'SEARCHING...BUS INIT: ...ERROR', 'BUS INIT: ...', 'BUS INIT: ...\r41 00 BE 3E B8 11']) {
    const elm = new Elm327(adapter({ '0100': `${response}\r\r` }));
    await assert.rejects(elm.obd('0100', '4100'), error => {
      assert.match(error.message, /^Adapter error for "0100": BUS INIT: /, response);
      assert.match(errorHint(error.message), /ignition ON/, response);
      return true;
    });
  }
  for (const text of ['BUSINIT: ...ERROR', 'BUS INIT ERROR', 'bus init: ...error', 'BUSINIT:', 'SEARCHING: BUSINIT: ERROR']) {
    for (const [command, prefix, answer] of [['0A', '4A', '4A 00'], ['04', '44', '44']]) {
      await assert.rejects(new Elm327(adapter({ [command]: `${text}\r${answer}\r` })).obd(command, prefix), /^Error: (Adapter error|Ambiguous or invalid response)/, `${command} ${text}`);
    }
  }
});

/**
 * An adapter on a car with one of the older (non-CAN) protocols. `modules` maps a sender address to its answer
 * lines for each request; with headers on, a line gets three header bytes and a checksum, as on a real adapter.
 */
function olderCar(modules, header = '48 6B') {
  let headers = false;
  let found = false;
  const sent = [];
  return {
    sent,
    describe: () => 'test adapter',
    open: async () => {},
    close: async () => {},
    sendRaw: async command => {
      sent.push(command);
      if (command === 'ATH1' || command === 'ATH0') headers = command === 'ATH1';
      if (command === 'ATZ') return 'ELM327 v1.5\r';
      if (command === 'ATDPN') return found ? 'A3\r' : 'A0\r';
      if (command.startsWith('AT')) return 'OK\r';
      const lines = Object.entries(modules).flatMap(([address, answers]) =>
        (answers[command] ?? []).map(line => (headers ? `${header} ${address} ${line} 5A` : line).replaceAll(' ', '')));
      const status = found ? '' : 'SEARCHING...\r';
      found = true;
      return `${status}${lines.length ? lines.join('\r') : 'NO DATA'}\r\r`;
    },
  };
}

/** Mode 09 on the older protocols: 20 bytes, four per numbered line, the 17 characters behind three zeros. */
function numberedVinLines(vin, filler = [0, 0, 0]) {
  const bytes = [...filler, ...Buffer.from(vin, 'ascii')].map(byte => byte.toString(16).padStart(2, '0').toUpperCase());
  return Array.from({ length: 5 }, (_, i) => `49 02 0${i + 1} ${bytes.slice(i * 4, i * 4 + 4).join(' ')}`);
}

test('a car on an older protocol: codes, freeze frame, live data, readiness and VIN, with nothing new sent to it', async () => {
  const car = olderCar({
    10: {
      '0101': ['41 01 84 07 65 04'],
      '03': ['43 01 33 01 34 01 35', '43 01 36 00 00 00 00'],
      '07': ['47 00 00 00 00 00 00'],
      '020200': ['42 02 00 01 33'],
      '020C00': ['42 0C 00 1A F8'],
      '010C': ['41 0C 1A F8'],
      '0902': numberedVinLines('1HGFC2F56GA000042'), // fictional test data
    },
  });
  const { client, server } = await clientFor(car);
  const read = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, `${name}: ${result.content[0].text}`);
    return JSON.parse(result.content[0].text);
  };
  try {
    const codes = await read('read_dtcs');
    assert.equal(codes.mil_on, true);
    assert.deepEqual(codes.stored_dtcs, ['P0133', 'P0134', 'P0135', 'P0136']);
    assert.deepEqual(codes.pending_dtcs, []);
    // Four codes do not fit in one line, so the same request is repeated with headers; one line needs no second read.
    // On CAN such a list would be damaged, so the adapter is asked for the protocol.
    assert.deepEqual(car.sent.slice(car.sent.indexOf('0101')), ['0101', '03', 'ATH1', '03', 'ATH0', 'ATDPN', '07']);
    assert.equal((await read('read_permanent_dtcs')).permanent_dtcs, null, 'no answer is unknown, not an empty list');
    assert.deepEqual((await read('read_freeze_frame')).freeze_frame, { dtc: 'P0133', conditions: { rpm: { value: 1726, unit: 'rpm' } } });
    assert.equal((await read('read_live_data', { pids: ['rpm'] })).live_data.rpm.value, 1726);
    assert.equal((await read('read_readiness')).readiness_monitors.evaporative_system, 'incomplete');
    assert.equal((await read('read_vin')).vin, '1HGFC2F56GA000042');
    const modules = await read('read_ecu_info');
    assert.equal(modules.supported, false);
    assert.equal(modules.protocol, 'ISO 9141-2');
    assert.ok(!car.sent.includes('04'));
  } finally { await client.close(); await server.close(); }
});

test('stored, pending and permanent codes in several lines are joined, with ISO 9141-2 and KWP headers', async () => {
  const seven = mode => [`${mode} 04 20 03 01 01 71`, `${mode} 01 33 01 34 01 35`, `${mode} 01 36 00 00 00 00`];
  const codes = ['P0420', 'P0301', 'P0171', 'P0133', 'P0134', 'P0135', 'P0136'];
  for (const header of ['48 6B', '87 F1']) {
    const car = olderCar({ 10: { '0101': ['41 01 87 07 65 04'], '03': seven(43), '07': seven(47), '0A': seven('4A') } }, header);
    const { client, server } = await clientFor(car);
    try {
      const read = async name => JSON.parse((await client.callTool({ name, arguments: {} })).content[0].text);
      const { stored_dtcs, pending_dtcs } = await read('read_dtcs');
      assert.deepEqual(stored_dtcs, codes, header);
      assert.deepEqual(pending_dtcs, codes, header);
      assert.deepEqual((await read('read_permanent_dtcs')).permanent_dtcs, codes, header);
    } finally { await client.close(); await server.close(); }
    // The format byte is the same for both modules; only the third header byte tells them apart.
    const two = new Elm327(olderCar({ 10: { '07': seven(47) }, 18: { '07': ['47 07 05 00 00 00 00'] } }, header));
    await assert.rejects(two.obd('07', '47'), /2 control modules answered \(10, 18\)/, header);
  }
});

test('trouble codes of two control modules are never combined without saying so', async () => {
  for (const [engine, transmission] of [
    [['43 01 33 00 00 00 00'], ['43 07 05 00 00 00 00']],
    [['43 01 33 01 34 01 35'], ['43 07 05 00 00 00 00']], // without headers this looks like one module with four codes
    [['43 00 00 00 00 00 00'], ['43 00 00 00 00 00 00']],
  ]) {
    const elm = new Elm327(olderCar({ 10: { '03': engine }, 18: { '03': transmission } }));
    await assert.rejects(elm.obd('03', '43'), /^Error: Ambiguous response to "03": 2 control modules answered \(10, 18\)/);
  }
});

test('a second read of trouble codes that does not match the first is an error, not a shorter list', async () => {
  const first = '43013301340135\r43013600000000\r';
  for (const second of [
    'NO DATA\r', '486B10430133013401355A\r', '486B10430133013401355A\r486B10430137000000005A\r', '43013301340135\r43013600000000\r',
    // The right codes in the right place, but not three header bytes and one checksum byte: the sender may be another byte.
    '486B1043013301340135\r486B1043013600000000\r', '486B10430133013401355A5A\r486B10430136000000005A5A\r',
  ]) {
    const reads = [first, second];
    const elm = new Elm327({ ...adapter(), sendRaw: async command => (command === '03' ? reads.shift() : 'OK') });
    await assert.rejects(elm.obd('03', '43'), /^Error: Ambiguous response to "03": a second read with headers did not match/, second);
  }
  // Other text between the lines: nothing is read again and nothing is joined.
  const elm = new Elm327(adapter({ '03': `${first}BUFFER FULL\r` }));
  await assert.rejects(elm.obd('03', '43'), /Ambiguous or invalid response/);
});

test('a line of codes of an older car that cannot be whole is read once more', async () => {
  const read = async (stored, ...pending) => {
    const car = olderCar({ 10: { '03': stored } });
    const send = car.sendRaw;
    car.sendRaw = async command => {
      const answer = await send(command);
      return command === '07' ? `${pending.length > 1 ? pending.shift() : pending[0]}\r\r` : answer;
    };
    const elm = new Elm327(car);
    await elm.obd('03', '43');
    const from = requests(car).length;
    return [parseDtcPayload(await elm.obd('07', '47'), false), requests(car).slice(from).length];
  };
  const none = ['43 00 00 00 00 00 00'];
  const [whole, codes] = ['47 01 71 03 00 00 00', ['P0171', 'P0300']];
  assert.deepEqual(await read(none, whole), [codes, 1]);
  // This car fills up its lines. P0171 and P0300 looked like C3103, like P0171 alone, or like no codes at all.
  for (const cut of ['47 01 71 03', '47 01 71', '47 00 00 00', '47 00', '47 01 71 03 00 0', '47 01 71 03 00 00']) assert.deepEqual(await read(none, cut, whole), [codes, 2], cut);
  // No line has more than seven bytes. These two lost the end of the first and the line end: P0447 was never sent.
  await assert.rejects(read(none, '47 01 71 03 00 04 47 01 28 00 00 00 00', 'NO DATA'), /^Error: Incomplete response to "07"/);
  // The second answer has to hold all that is left of them, or a code would be gone without a word.
  await assert.rejects(read(none, '47 01 71 03 00 04 47 01 28 00 00 00 00', whole), /^Error: Incomplete response to "07"/);
  // A car that does not fill up its lines is asked as often as before, also when three codes make a full one.
  for (const stored of ['43 01 33', '43 01 33 01 34 01 35']) assert.deepEqual(await read([stored], '47 01 71 03 00'), [codes, 1], stored);
  // After a new start it can be another car: four bytes are a whole list on CAN.
  const car = olderCar({ 10: { '03': none, '07': ['47 01 04 20'] } });
  const elm = new Elm327(car);
  await elm.obd('03', '43');
  await elm.reconnect();
  await elm.obd('07', '47');
  assert.deepEqual(requests(car), ['03', '07']);
});

test('a list that is longer or shorter than its count says is read once more', async () => {
  const read = async (...answers) => {
    const car = inTurn('03', ...answers.map(answer => `${answer}\r`));
    const bytes = await new Elm327(car).obd('03', '43');
    return [bytes.map(byte => byte.toString(16).padStart(2, '0')).join(' '), requests(car).length];
  };
  for (const list of ['00', '01 04 20', '02 04 20 01 71', '01 71 00 00 00 00', '01 04 20 00 00 00']) assert.deepEqual(await read(`43 ${list}`), [list, 1], 'a whole list is asked for once');
  // The very first list, without one of its bytes: P0171 on an older car, and P0420 on a car with CAN that fills up its list.
  for (const list of ['01 71 00 00 00 00', '01 04 20 00 00 00']) {
    const bytes = list.split(' ');
    for (const at of bytes.keys()) assert.deepEqual(await read(`43 ${bytes.filter((_, i) => i !== at).join(' ')}`, `43 ${list}`), [list, 2], `${list} without byte ${at + 1}`);
  }
  for (const damaged of ['43 01', '43 04', '43 20']) assert.deepEqual(await read(damaged, '43 01 04 20'), ['01 04 20', 2], damaged);
  // The same answer twice: this car leaves places empty behind its codes, and later lists are not read twice for that.
  const car = adapter({ '03': '43 01 04 20 00 00\r', '07': '47 01 01 71 00 00\r' });
  const elm = new Elm327(car);
  assert.deepEqual([parseDtcPayload(await elm.obd('03', '43'), true), parseDtcPayload(await elm.obd('07', '47'), true), requests(car)], [['P0420'], ['P0171'], ['03', '03', '07']]);
});

test('codes of two control modules that lost the line end between them are not replaced by the answer of one module', async () => {
  // 7E9 has P038D and U0191. It does not answer the second time, and 7E8 alone says that there are no codes.
  for (const first of ['4A 00 4A 02 03 8D C1 91', '4A 0 4A 02 03 8D C1 91', '4A 02 03 8D C1 9 4A 00']) {
    await assert.rejects(new Elm327(inTurn('0A', `${first}\r`, '4A 00\r')).obd('0A', '4A'), /^Error: Incomplete response to "0A"/, first);
  }
});

test('the numbered VIN lines of older protocols are joined only when complete, in order and from one module', async () => {
  const lines = numberedVinLines('1HGFC2F56GA000042'); // fictional test data
  for (const wrong of [
    lines.slice(0, 4),
    lines.filter((_, i) => i !== 2),
    [0, 1, 3, 2, 4].map(i => lines[i]), // still 17 valid characters, but a false VIN
    [0, 1, 1, 3, 4].map(i => lines[i]), // the same with one line lost and one repeated
    [...lines, ...lines],
    lines.flatMap(line => [line, line]),
    numberedVinLines('1HGFC2F56GA000042', [0, 0, 1]),
  ]) {
    const car = olderCar({ 10: { '0902': wrong } });
    const { client, server } = await clientFor(car);
    try {
      const result = await client.callTool({ name: 'read_vin', arguments: {} });
      assert.equal(result.isError, true, wrong.join(' | '));
      assert.doesNotMatch(result.content[0].text, /1HGFC2F56GA000042/);
      assert.deepEqual(requests(car), ['0100', '0902'], 'a damaged answer is not read again');
    } finally { await client.close(); await server.close(); }
  }
});

/** An adapter on a fake clock: every request to the vehicle takes 12 seconds, long enough for a protocol search. */
function searchingAdapter(t, answer) {
  const car = { ...adapter(), clock: 0, sent: [] };
  t.mock.method(performance, 'now', () => car.clock);
  car.sendRaw = async command => {
    car.sent.push(command);
    if (command.startsWith('AT')) return { ATZ: 'ELM327', ATDPN: 'A0', ATRV: '12.4V' }[command] ?? 'OK';
    car.clock += 12000;
    return answer(command);
  };
  return car;
}

test('when the car does not answer, reading many values causes one protocol search, and a later try searches again', async t => {
  let ignition = false;
  const car = searchingAdapter(t, () => (ignition ? '41 0C 1A F8\r' : 'SEARCHING...\rUNABLE TO CONNECT\r'));
  const { client, server } = await clientFor(car);
  const read = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  try {
    const live = (await read('read_live_data')).live_data;
    assert.ok(Object.keys(live).length > 5);
    for (const [sensor, value] of Object.entries(live)) assert.match(value.error, /UNABLE TO CONNECT/, sensor);
    assert.deepEqual(requests(car), ['0100']);
    car.clock += 1000;
    const report = await read('read_diagnostic_report');
    assert.match(report.sections.read_dtcs.data.error, /UNABLE TO CONNECT/);
    assert.match(report.sections.read_dtcs.data.hint, /ignition ON/);
    assert.equal(report.sections.read_readiness.is_error, true);
    assert.deepEqual(requests(car), ['0100', '0101']);
    ignition = true;
    car.clock += 1000;
    assert.equal((await read('read_live_data', { pids: ['rpm'] })).live_data.rpm.value, 1726);
  } finally { await client.close(); await server.close(); }
});

test('a car that does not know the first request is found all the same: the adapter looks for it with 0100, once', async () => {
  const answers = { '0100': '41 00 BE 3E B8 11', '0101': '41 01 00 07 65 04', '03': '43 00', '07': '47 00', '010C': '41 0C 1A F8' };
  const ask = async (tool, args = {}) => {
    // On CAN and J1850 an adapter searches with the request that it gets, and finds the car only if a module answers it.
    const car = { ...adapter(), sent: [], found: false };
    car.sendRaw = async command => {
      car.sent.push(command);
      if (command.startsWith('AT')) return command === 'ATZ' ? 'ELM327' : 'OK';
      const status = car.found ? '' : 'SEARCHING...\r';
      car.found ||= command in answers;
      return `${status}${answers[command] ?? (car.found ? 'NO DATA' : 'UNABLE TO CONNECT')}\r\r`;
    };
    const { client, server } = await clientFor(car);
    try {
      const { text } = (await client.callTool({ name: tool, arguments: args })).content[0];
      const first = requests(car);
      await client.callTool({ name: tool, arguments: args });
      return { text, first, again: requests(car).slice(first.length) };
    } finally { await client.close(); await server.close(); }
  };
  for (const [tool, args, command, says] of [
    ['read_permanent_dtcs', {}, '0A', /No answer to Mode 0A: the vehicle may not support permanent codes/],
    ['read_vin', {}, '0902', /NO DATA for \\"0902\\" \(parameter not supported/],
    ['read_freeze_frame', {}, '020200', /Freeze frame unavailable: the vehicle returned no data/],
    ['read_live_data', { pids: ['odometer'] }, '01A6', /No data: the PID may be unsupported/],
  ]) {
    const { text, first, again } = await ask(tool, args);
    assert.match(text, says, tool);
    assert.deepEqual([first, again], [['0100', command], [command]], tool);
  }
  // Two calls at the same time look for the car together.
  const car = adapter({ ATDPN: 'A6', '0100': answers['0100'], '0A': '4A 00', '010C': answers['010C'] });
  const { client, server } = await clientFor(car);
  try {
    await Promise.all([['read_permanent_dtcs', {}], ['read_live_data', { pids: ['rpm'] }]].map(([name, args]) => client.callTool({ name, arguments: args })));
    assert.deepEqual(requests(car).sort(), ['0100', '010C', '0A']);
  } finally { await client.close(); await server.close(); }
  // Every car answers the first request of these, and an unknown name is not a reason to ask the car anything.
  assert.deepEqual((await ask('read_dtcs')).first, ['0101', '03', '07']);
  // This one sends 0100 itself, and once more when a single module answers: that one could be the gearbox.
  assert.equal((await ask('read_supported_pids')).first.filter(command => command === '0100').length, 2);
  assert.deepEqual((await ask('read_live_data', { pids: ['boost'] })).first, []);
});

test('after a failed search, adapter commands still work', async t => {
  const car = searchingAdapter(t, () => 'SEARCHING...\rUNABLE TO CONNECT\r');
  const { client, server } = await clientFor(car);
  try {
    await client.callTool({ name: 'read_dtcs', arguments: {} });
    const voltage = await client.callTool({ name: 'read_battery_voltage', arguments: {} });
    assert.equal(JSON.parse(voltage.content[0].text).voltage, 12.4);
    const from = car.sent.length;
    const modules = await client.callTool({ name: 'read_ecu_info', arguments: {} });
    assert.match(modules.content[0].text, /UNABLE TO CONNECT \(not sent/);
    assert.deepEqual(car.sent.slice(from), ['ATH1', 'ATDPN', 'ATH0']);
  } finally { await client.close(); await server.close(); }
});

test('a first request with headers on also gets the time that a protocol search needs', async () => {
  const limits = {};
  const elm = new Elm327({ ...adapter(), sendRaw: async (command, limit) => {
    limits[command] = limit;
    return command.startsWith('AT') ? 'OK' : '486B104100BE3EB8115A';
  } });
  await elm.withHeaders(async send => { await send('ATDPN'); await send('0100'); await send('0900'); });
  assert.equal(limits['0100'], 30000);
  assert.equal(limits.ATDPN, undefined);
  assert.equal(limits['0900'], undefined);
});

test('text beside the one valid line of a code list is an error: it may be a damaged answer or a list that was cut', async () => {
  for (const [tool, command, response] of [
    ['read_permanent_dtcs', '0A', '4A 00\r4A 01 04 20 <RX ERROR'],
    ['read_permanent_dtcs', '0A', '4A 01 33 01 34 01 35\rBUFFER FULL'],
    ['read_dtcs', '07', '47 00\r47 01 04 20 <RX ERROR'],
    ['read_dtcs', '07', 'BUS INIT: ...OK\r47 01 33 01 34 01 35\rBUFFER FULL'],
    ['read_dtcs', '03', '43 00\rSOME OTHER TEXT'],
  ]) {
    const { client, server } = await clientFor({ '0101': '41 01 00 07 65 04', '03': '43 00', '07': '47 00', [command]: `${response}\r` });
    try {
      const result = await client.callTool({ name: tool, arguments: {} });
      assert.equal(result.isError, true, response);
      assert.match(JSON.parse(result.content[0].text).error, new RegExp(`^Ambiguous or invalid response to "${command}": `), response);
    } finally { await client.close(); await server.close(); }
  }
});

test('for other requests a harmless remark is ignored, but a second answer that arrived damaged is not', async () => {
  for (const [command, prefix, answer, bytes, damaged] of [
    ['0101', '4101', '41 01 00 07 65 04', [0x00, 0x07, 0x65, 0x04], '41 01 81 04 00 00 <RX ERROR'], // would read as "no codes, light off"
    ['020200', '420200', '42 02 00 00 00', [0x00, 0x00], '42 02 00 04 20 <RX ERROR'], // would read as "no freeze frame"
    ['010C', '410C', '41 0C 1A F8', [0x1a, 0xf8], '410C00?0'],
  ]) {
    const read = response => new Elm327(adapter({ [command]: `${response}\r` })).obd(command, prefix);
    for (const response of [answer, `ADAPTER REMARK\r${answer}`, `${answer}\rADAPTER REMARK`]) assert.deepEqual(await read(response), bytes, response);
    for (const response of [`${answer}\r${damaged}`, `${damaged}\r${answer}`, damaged]) await assert.rejects(read(response), /^Error: Ambiguous or invalid response/, response);
  }
});

test('clearing on a real adapter is done only when 44 is the whole answer, and the request is sent once', async () => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  try {
    const uncertain = /^It is not certain whether the codes were cleared/;
    for (const [response, hint] of [
      ['44'],
      ['BUS INIT: ...OK\r44'],
      ['BUS INIT: ...ERROR', /ignition ON/], // the request did not reach the car
      ['44\r7F 04 22 <RX ERROR', uncertain],
      ['BUS INIT: ...OK\r44\rLV RESET', uncertain],
      ['44\r44', uncertain],
      ['44 00 00 00 00 00 00\r44 00 00 00 00 00 00', uncertain], // looks like a code list, but is never read a second time
      ['0: 44', uncertain], // nor is a line that is not whole
      ['44 <DATA ERROR', uncertain],
      ['STOPPED', uncertain],
      ['NO DATA', uncertain],
    ]) {
      const car = adapter({ '04': `${response}\r` });
      const { client, server } = await clientFor(car, false, { action: 'accept', content: { approve: true } });
      try {
        const result = await client.callTool({ name: 'clear_dtcs', arguments: { confirm: true } });
        const data = JSON.parse(result.content[0].text);
        assert.equal(data.cleared === true, hint === undefined, response);
        assert.equal(result.isError === true, hint !== undefined, response);
        if (hint) assert.match(data.hint, hint, response);
        if (hint === uncertain) assert.doesNotMatch(data.hint, /try again/i, response);
        assert.deepEqual(requests(car), ['0101', '04'], response); // this car has no answer to 0101, which changes nothing
      } finally { await client.close(); await server.close(); }
    }
  } finally {
    if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR;
    else process.env.OBD2MCP_ENABLE_CLEAR = old;
  }
});

test('when the link is lost while codes are being cleared, that is uncertain; reading them again needs a reconnect first', async () => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  try {
    for (const lost of ['Serial adapter connection closed', 'Timeout waiting for adapter response to "04" (8000 ms)']) {
      let gone = false;
      const car = { ...adapter(), sendRaw: async command => {
        if (gone) throw new Error(`Adapter connection is unusable; reconnect (the reconnect tool) or restart the server: ${lost}`);
        gone = command === '04';
        if (gone) throw new Error(lost);
        return command === '0101' ? '41 01 00 07 65 04' : 'OK';
      } };
      const { client, server } = await clientFor(car, false, { action: 'accept', content: { approve: true } });
      try {
        const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
        const cleared = await call('clear_dtcs', { confirm: true });
        assert.equal(cleared.error, lost);
        assert.match(cleared.hint, /^It is not certain whether the codes were cleared/);
        assert.match((await call('read_dtcs')).hint, /ask Claude to reconnect/);
      } finally { await client.close(); await server.close(); }
    }
  } finally {
    if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR;
    else process.env.OBD2MCP_ENABLE_CLEAR = old;
  }
});

test('right after a failed search the request to clear codes is not sent', async t => {
  let ignition = false;
  const car = searchingAdapter(t, () => (ignition ? '44\r' : 'UNABLE TO CONNECT\r'));
  const elm = new Elm327(car);
  await assert.rejects(elm.obd('0101', '4101'), /UNABLE TO CONNECT$/);
  ignition = true;
  await assert.rejects(elm.obd('04', '44'), /UNABLE TO CONNECT \(not sent/);
  assert.deepEqual(requests(car), ['0101']);
  car.clock += 1000;
  assert.deepEqual(await elm.obd('04', '44'), []);
  assert.deepEqual(requests(car), ['0101', '04']);
});

test('a car that refuses a request as not supported does not lose what it did answer', async t => {
  // KWP2000 cars refuse with 7F, the mode and a reason, where CAN cars stay silent.
  const refused = { '07': '7F 07 11', '0A': '7F 0A 11', '020B00': '7F 02 12', '0110': '7F 01 12' };
  const { client, server } = await clientFor({
    '0101': '41 01 82 07 65 04', '03': '43 04 20 01 71 00 00', '020200': '42 02 00 04 20', '020500': '42 05 00 7B', '010C': '41 0C 0B B8', ...refused,
    ...Object.fromEntries(['04', '06', '07', '0C', '0D'].map(pid => [`02${pid}00`, 'NO DATA'])),
  });
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  const codes = await call('read_dtcs');
  assert.deepEqual([codes.stored_dtcs, codes.pending_dtcs], [['P0420', 'P0171'], null]);
  assert.match((await call('read_permanent_dtcs')).note, /reported Mode 0A \(permanent codes\) as unsupported/);
  assert.deepEqual((await call('read_freeze_frame')).freeze_frame, { dtc: 'P0420', conditions: { coolant_temp: { value: 83, unit: 'degC' } } });
  const live = (await call('read_live_data', { pids: ['rpm', 'maf'] })).live_data;
  assert.equal(live.rpm.value, 750);
  assert.match(live.maf.error, /^No data/);
});

test('one module refusing a request does not hide the answer of another; other refusals stay errors', async () => {
  const beside = new Elm327(adapter({ '0101': '41 01 82 07 65 04\r7F 01 11', '03': '7F 03 12\r43 04 20 01 71 00 00' }));
  assert.deepEqual(await beside.obd('0101', '4101'), [0x82, 0x07, 0x65, 0x04]);
  assert.deepEqual(parseDtcPayload(await beside.obd('03', '43')), ['P0420', 'P0171']);
  // 21 (busy), 22 (conditions not correct) and 78 (answer follows) do not mean "not supported".
  for (const code of ['21', '22', '78']) await assert.rejects(new Elm327(adapter({ '07': `7F 07 ${code}` })).obd('07', '47'), /Unexpected response to "07"/);
  await assert.rejects(new Elm327(adapter({ '07': '7F 03 11' })).obd('07', '47'), /Unexpected response to "07"/); // about another request
  await assert.rejects(new Elm327(adapter({ '04': '7F 04 11' })).obd('04', '44'), /Unexpected response to "04"/);
  await assert.rejects(new Elm327(adapter({ '04': '44\r7F 04 11' })).obd('04', '44'), /Ambiguous/);
});

test('reads go on after the adapter restarted with its echo on, as when the engine is started', async t => {
  const echo = { '0101': '0101\r41 01 81 07 65 04 \r', '03': '03\rSEARCHING...\r43 01 04 20 \r', '07': '07\r47 00 \r', '010C': '01 0C\r41 0C 0B B8 \r', '0902': '0902\r014 \r0: 49 02 01 31 48 47 \r1: 46 43 32 46 35 36 47 \r2: 41 30 30 30 30 34 32 \r' };
  const { client, server } = await clientFor(echo);
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  const codes = await call('read_dtcs');
  assert.deepEqual([codes.stored_dtcs, codes.pending_dtcs], [['P0420'], []]);
  assert.equal((await call('read_live_data', { pids: ['rpm'] })).live_data.rpm.value, 750);
  assert.equal((await call('read_vin')).vin, '1HGFC2F56GA000042');
  // Only the request itself, and only as the first line, is an echo.
  for (const response of ['0101', '41 01 81 07 65 04\r0101', '0103\r41 01 81 07 65 04', '0101\r0101\r41 01 81 07 65 04']) {
    await assert.rejects(new Elm327(adapter({ '0101': response })).obd('0101', '4101'), /response to "0101"/, response);
  }
});

test('a code list that can be whole or have lost a byte: the protocol decides, and only then the adapter is asked for it', async () => {
  const read = async (protocol, list, count) => {
    const car = adapter({ ATDPN: protocol, '0101': `41 01 0${count} 07 65 04`, '03': `43 ${list}`, '07': `47 ${list}`, '0A': `4A ${list}` });
    const { client, server } = await clientFor(car);
    try {
      const call = async name => JSON.parse((await client.callTool({ name, arguments: {} })).content[0].text);
      const [{ error, stored_dtcs, pending_dtcs }, permanent] = [await call('read_dtcs'), await call('read_permanent_dtcs')];
      return { car, errors: [error, permanent.error], lists: [stored_dtcs, pending_dtcs, permanent.permanent_dtcs] };
    } finally { await client.close(); await server.close(); }
  };
  for (const [protocol, list, codes] of [
    ['A6', '01 03 00 00 00', ['P0300']], ['A8', '02 04 20 00 00', ['P0420']], ['7', '01 00 00', []], // CAN
    ['A3', '04 20', ['P0420']], ['5', '01 71 03 00', ['P0171', 'P0300']], // older
    ['A6', '01 04 20', ['P0420']], ['A3', '04 20 00 00 00 00', ['P0420']],
    // CAN lists that the car fills up with zeros, and the same bytes on an older car.
    ['A6', '01 04 20 00 00 00', ['P0420']], ['A8', '02 04 20 01 71 00', ['P0420', 'P0171']], ['A6', '00 00 00 00 00 00', []],
    ['A3', '01 04 20 00 00 00', ['P0104', 'P2000']], ['5', '01 71 00 00 00 00', ['P0171']], ['A3', '00 01 03 8D', ['P0001', 'P038D']],
  ]) {
    const { car, errors, lists } = await read(protocol, list, codes.length);
    assert.deepEqual([errors, lists], [[undefined, undefined], [codes, codes, codes]], `${protocol}: ${list}`);
    // The first list is longer than its count says, so it is read twice. For the protocol nothing is sent to the car. A filled up
    // list does not fit it: then the address is asked for, twice because this adapter shows none.
    const more = codes[0] === 'P0420' && list.length === 17 && protocol !== 'A3' ? 2 : 0;
    assert.deepEqual(requests(car), ['0101', '03', ...(list === '01 03 00 00 00' ? ['03'] : []), '07', '0A'].flatMap(cmd => Array(cmd === '0101' ? 1 : 1 + more).fill(cmd)), `${protocol}: ${list}`);
    assert.equal(car.sent.filter(command => command === 'ATDPN').length, /^(01 00 00|01 04 20|[0 ]+)$/.test(list) ? 0 : 3, list);
  }
  // The same bytes on the other kind of car, or when the adapter does not know: a part can be missing.
  for (const [protocol, list] of [['A3', '01 03 00 00 00'], ['A6', '04 20'], ['A9', '01 71 03 00'], ['A6', '01 04 20 AA AA AA'], ['?', '01 03 00 00 00'], ['A0', '01 71 03 00'], ['A6', '00 01 03 8D'], ['A6', '4A 02 04 20 01 71'], ['?', '00 01 03 8D']]) {
    for (const error of (await read(protocol, list, 0)).errors) assert.match(error ?? '', /^Incomplete DTC response/, `${protocol}: ${list}`);
  }
});

test('more than three codes on an older car are read although another module refuses the request', async () => {
  const car = olderCar({ 10: { '03': ['43 01 71 03 00 04 20', '43 07 00 00 00 00 00'] }, 18: { '03': ['7F 03 11'] } }, '87 F1');
  assert.deepEqual(parseDtcPayload(await new Elm327(car).obd('03', '43')), ['P0171', 'P0300', 'P0420', 'P0700']);
  assert.deepEqual(requests(car), ['03', '03']);
  // Any other refusal can still be followed by an answer.
  await assert.rejects(new Elm327(olderCar({ 10: { '03': ['43 01 71 03 00 04 20', '43 07 00 00 00 00 00'] }, 18: { '03': ['7F 03 78'] } })).obd('03', '43'), /Ambiguous/);
});
