import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { Elm327 } from '../dist/elm327.js';
import { TcpTransport } from '../dist/transport.js';
import { buildServer } from '../dist/server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { parseDtcPayload } from '../dist/dtc.js';
import { MockTransport } from '../dist/mock.js';

function adapter(responses = {}) {
  let opens = 0;
  return {
    get opens() { return opens; },
    describe: () => 'test adapter',
    open: async () => { opens++; await new Promise(resolve => setTimeout(resolve, 5)); },
    close: async () => {},
    sendRaw: async command => responses[command] ?? (command === 'ATZ' ? 'ELM327' : 'OK'),
  };
}

async function clientFor(responses, mock = false, approval) {
  const elm = new Elm327(adapter(responses));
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
  assert.deepEqual(parseDtcPayload([1, 4, 32, 0, 0]), ['P0420']);
});

test('rejects unsupported adapter initialization commands', async () => {
  const elm = new Elm327(adapter({ ATE0: '?' }));
  await assert.rejects(elm.at('ATI'), /Adapter rejected ATE0/);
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
  const { client, server } = await clientFor({ '0101': '41 01 81 07 E5 04', '03': 'NO DATA', '07': 'NO DATA' });
  try {
    const result = await client.callTool({ name: 'read_dtcs', arguments: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Incomplete stored DTC response/);
  } finally { await client.close(); await server.close(); }
});

test('NO DATA is reported as unavailable rather than a confirmed empty list', async () => {
  const { client, server } = await clientFor({ '0101': '41 01 00 07 E5 04', '03': 'NO DATA', '07': 'NO DATA' });
  try {
    const result = await client.callTool({ name: 'read_dtcs', arguments: {} });
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.stored_dtcs, null);
    assert.equal(data.pending_dtcs, null);
  } finally { await client.close(); await server.close(); }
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

test('freeze frame propagates communication errors', async () => {
  const { client, server } = await clientFor({ '020200': '42 02 00 04 20', '020400': 'CAN ERROR' });
  try {
    const result = await client.callTool({ name: 'read_freeze_frame', arguments: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /CAN ERROR/);
  } finally { await client.close(); await server.close(); }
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

test('petrol readiness reports engine_type spark_ignition', async () => {
  const { client, server } = await clientFor({ '0101': '41 01 00 07 E5 04' });
  try {
    const data = JSON.parse((await client.callTool({ name: 'read_readiness', arguments: {} })).content[0].text);
    assert.equal(data.engine_type, 'spark_ignition');
    assert.equal(data.readiness_monitors.evaporative_system, 'incomplete');
    assert.equal('pm_filter' in data.readiness_monitors, false);
  } finally { await client.close(); await server.close(); }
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
    for (const [approval, allowed] of [[{ action: 'decline' }, false], [{ action: 'accept', content: { approve: false } }, false], [{ action: 'accept', content: { approve: true } }, true]]) {
      const { client, server } = await clientFor({ '04': '44' }, false, approval);
      try {
        const result = await client.callTool({ name: 'clear_dtcs', arguments: { confirm: true } });
        assert.equal(result.isError === true, !allowed);
        if (allowed) assert.equal(JSON.parse(result.content[0].text).cleared, true);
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
