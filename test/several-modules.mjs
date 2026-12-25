import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { runCheck } from '../dist/check.js';
import { compareReports } from '../dist/compare.js';
import { Elm327 } from '../dist/elm327.js';
import { errorHint } from '../dist/hints.js';
import { isPending } from '../dist/modules.js';
import { renderReport } from '../dist/report-text.js';
import { buildServer } from '../dist/server.js';
import { ENGINE, GEARBOX, carWith, codeBytes, hex, listOf, printed, says } from './car-fakes.mjs';

// Cars on which several control modules answer the same request, for example the engine and an automatic transmission.

const requests = car => car.sent.filter(command => !command.startsWith('AT'));

async function session(t, car, approval) {
  const server = buildServer(new Elm327(car, ms => car.sleep(ms)), false, { reportDir: null, sleep: async () => {} });
  const client = new Client({ name: 'modules-test', version: '1' }, approval ? { capabilities: { elicitation: { form: {} } } } : {});
  if (approval) client.setRequestHandler(ElicitRequestSchema, async () => ({ action: 'accept', content: { approve: true } }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const { text } = result.content[0];
    return text.startsWith('{') ? { isError: result.isError === true, ...JSON.parse(text) } : text;
  };
}

for (const [label, [first, second, third], can] of [
  ['CAN with 11-bit addresses', ['7E8', '7E9'], true], ['CAN with 29-bit addresses, three modules', ['18DAF110', '18DAF11E', '18DAF128'], true], ['an older protocol', ['10', '18'], false],
]) {
  test(`${label}: the codes of all modules, and which module each one comes from`, async t => {
    const car = carWith({
      [first]: says({ stored: ['P0420', 'P0171'], pending: ['P0455'], permanent: ['P0420'], can }),
      [second]: says({ stored: ['P0730', 'P0420'], permanent: ['P0730'], light: false, can }),
      ...(third ? { [third]: says({ permanent: [], can }) } : {}),
    });
    const call = await session(t, car);
    const codes = await call('read_dtcs');
    assert.equal(codes.isError, false, codes.error);
    assert.deepEqual([codes.mil_on, codes.dtc_count, codes.stored_dtcs, codes.pending_dtcs], [true, 4, ['P0420', 'P0171', 'P0730'], ['P0455']]);
    assert.deepEqual(codes.modules, [
      { address: first, usual_role: 'engine', mil_on: true, dtc_count: 2, stored_dtcs: ['P0420', 'P0171'], pending_dtcs: ['P0455'] },
      { address: second, usual_role: 'transmission', mil_on: false, dtc_count: 2, stored_dtcs: ['P0730', 'P0420'], pending_dtcs: [] },
      ...(third ? [{ address: third, mil_on: false, dtc_count: 0, stored_dtcs: [], pending_dtcs: [] }] : []),
    ]);
    assert.ok(codes.code_info.P0730);
    const permanent = await call('read_permanent_dtcs');
    assert.deepEqual([permanent.permanent_dtcs, permanent.modules.map(m => m.permanent_dtcs)], [['P0420', 'P0730'], [['P0420'], ['P0730'], ...(third ? [[]] : [])]]);
    // One request more than for a car with one module: the first is repeated, and headers stay on from then on.
    // On the older protocols, a list with codes is read twice as well.
    assert.deepEqual(car.sent.slice(car.sent.indexOf('0101')), ['0101', 'ATH1', '0101', ...['03', '07', '0A'].flatMap(list => (can ? [list] : [list, list]))]);
  });
}

test('modules that fill up their lists with zeros: the address of each one shows how its list is to be read', async t => {
  const lists = { '03': '43010420000000', '07': '47020705070600' };
  for (const [[first, second], stored, pending] of [[['7E8', '7E9'], ['P0420'], ['P0705', 'P0706']], [['18DAF110', '18DAF118'], ['P0420'], ['P0705', 'P0706']], [['10', '18'], ['P0104', 'P2000'], ['P0207', 'P0507', 'P0600']]]) {
    const status = `4101${hex([0x80 | stored.length])}076504`;
    const call = await session(t, carWith({ [first]: { '0101': status, ...lists }, [second]: says({ stored: ['P0730'], can: first.length > 2 }) }));
    const codes = await call('read_dtcs');
    assert.deepEqual(codes.modules?.map(m => [m.address, m.stored_dtcs, m.pending_dtcs]), [[first, stored, pending], [second, ['P0730'], []]], codes.error);
  }
});

test('a list as the first thing that is asked: 0100 shows before that the car has two modules', async t => {
  // Without that, two lists that are filled up with zeros looked like the lines of an older car.
  for (const second of ['4A00', '4A020705070600']) {
    const car = carWith({ '7E8': { ...ENGINE, '0A': '4A010420000000' }, '7E9': { ...GEARBOX, '0A': second } });
    const { modules, error } = await (await session(t, car))('read_permanent_dtcs');
    assert.deepEqual(modules?.map(m => [m.address, m.permanent_dtcs]), [['7E8', ['P0420']], ['7E9', second === '4A00' ? [] : ['P0705', 'P0706']]], error);
    assert.deepEqual(requests(car), ['0100', '0100', '0A']);
  }
});

test('no codes, and a light that is off, only if every module says so', async t => {
  const read = async gearbox => (await session(t, carWith({ '7E8': says({ permanent: [] }), '7E9': gearbox })))('read_diagnostic_report').then(report => ({ ...report.sections.read_dtcs.data, ...report.sections.read_permanent_dtcs.data }));
  const all = await read(says({ permanent: [] }));
  assert.deepEqual([all.mil_on, all.dtc_count, all.stored_dtcs, all.pending_dtcs, all.permanent_dtcs], [false, 0, [], [], []]);
  // A module that never answers 07 or 0A, or refuses them as not supported (7F, the mode, 11): unknown, for itself and for the car.
  for (const no of [undefined, mode => `7F${mode}11`]) {
    const some = await read({ ...says({}), '07': no?.('07'), '0A': no?.('0A') });
    assert.deepEqual([some.mil_on, some.stored_dtcs, some.pending_dtcs, some.permanent_dtcs], [false, [], null, null]);
    assert.match(some.note, /null means unknown, never that there are no codes/);
  }
  const light = await read({ ...says({}), '0101': undefined });
  assert.deepEqual([light.mil_on, light.dtc_count, light.modules], [null, null, [{ address: '7E8', usual_role: 'engine', permanent_dtcs: [] }, { address: '7E9', usual_role: 'transmission', permanent_dtcs: null }]]);
});

test('the readiness monitors are never those of the gearbox alone, when the engine is silent once or its line is damaged', async t => {
  // Asked for first, 0101 would show one answer only. A line of data with foreign characters in it is no remark of the adapter.
  for (const [first, second, can] of [['7E8', '7E9', true], ['10', '18', false]]) for (const damaged of [null, { raw: ['410\u00fc8176504\u00fc'] }]) {
    const engine = says({ stored: ['P0420'], can });
    const once = answer => (read, headers) => (read === 1 && (damaged === null || !headers) ? damaged : answer);
    const car = carWith({ [first]: { ...ENGINE, ...engine, '0101': once(engine['0101']) }, [second]: { ...GEARBOX, ...says({ light: false, monitors: '000000', can }) } });
    const readiness = await (await session(t, car))('read_readiness');
    assert.deepEqual([readiness.error, readiness.module, readiness.mil_on, readiness.supported_count], [undefined, first, true, 7]);
  }
  // The same without names: the coolant temperature of the gearbox is not that of the engine.
  const car = carWith({ '7E8': { ...ENGINE, '0105': read => (read === 1 ? { raw: ['41!057B'] } : '41057B') }, '7E9': { '0105': '410550' } });
  const { live_data } = await (await session(t, car))('read_live_data', { pids: ['coolant_temp'] });
  assert.deepEqual([live_data.coolant_temp.value, live_data.coolant_temp.module], [83, '7E8']);
});

test('a NUL byte in an answer of several modules is always an error: it can stand for the line of one of them', async t => {
  const car = carWith({ '7E8': { ...ENGINE, ...says({}) }, '7E9': { ...GEARBOX, ...says({}) } });
  const call = await session(t, car);
  const coolant = async () => (await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp;
  assert.deepEqual(await coolant(), { value: 83, unit: 'degC', module: '7E8' });
  car.hadNul = true;
  assert.match((await coolant()).error, /^Incomplete response to "0105": a part of the answer may be missing \(NUL byte\)$/);
  car.hadNul = false;
  assert.equal((await coolant()).value, 83);
});

test('an adapter that went to another car without a new connection: never "no codes", and the note says what to do', async t => {
  const car = carWith({ '7E8': says({ stored: ['P0420'] }), '7E9': says({ stored: ['P0730'] }) });
  const call = await session(t, car);
  assert.doesNotMatch((await call('read_dtcs')).note, /another car/);
  car.modules['7E8'] = says({});
  delete car.modules['7E9'];
  const other = await call('read_dtcs');
  assert.deepEqual([other.mil_on, other.stored_dtcs, other.pending_dtcs], [null, null, null]);
  assert.match(other.note, /if the adapter was moved, call reconnect and read again/);
  await call('reconnect');
  const again = await call('read_dtcs');
  assert.deepEqual([again.mil_on, again.stored_dtcs, again.pending_dtcs, again.modules], [false, [], [], undefined]);
});

test('an engine that is known, but silent when codes are read, is not left out: the lists of the gearbox are not those of the car', async t => {
  for (const [engine, gearbox, can] of [['7E8', '7E9', true], ['10', '18', false], ['7A', '6E', false]]) {
    const monitors = '040000';
    const car = carWith({ [engine]: { ...ENGINE, ...(engine === '7A' ? { '0101': '410181076504' } : {}) }, [gearbox]: { ...says({ monitors, can, permanent: [] }), ...GEARBOX } });
    const call = await session(t, car);
    assert.equal((await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp.module, engine);
    delete car.modules[engine]['0101'];
    for (const [tool, lists] of [['read_dtcs', ['stored_dtcs', 'pending_dtcs']], ['read_permanent_dtcs', ['permanent_dtcs']]]) {
      const result = await call(tool);
      for (const list of lists) assert.deepEqual([result[list], Object.fromEntries(result.modules.map(m => [m.address, m[list]]))], [null, { [engine]: null, [gearbox]: [] }], `${tool} ${engine} ${list}`);
    }
    assert.match((await call('read_dtcs')).note, /if the adapter was moved, call reconnect and read again/);
  }
});

test('an answer that cannot be used is an error of its module, and the others stay readable', async t => {
  const long = ['P0420', 'P0171', 'P0301', 'P0455'];
  for (const [label, stored, error] of [
    ['a frame is lost', { raw: ['7E9100A430407300715'] }, /Incomplete answer from 7E9/],
    ['frames in the wrong order', { raw: ['7E9100A430407300715', '7E9220720075000AAAA'] }, /Frame out of sequence from 7E9/],
    ['a character is lost', { raw: ['7E90643020730071AA'] }, /Unexpected line in a headered response|Incomplete frame from 7E9/],
    ['a byte is lost, and the filler would take its place', { raw: ['7E906430207300715'] }, /Incomplete frame from 7E9/],
    ['fewer codes than the module counts, and not the same ones twice', read => (read === 1 ? '43010730' : '43010715'), /7E9 stored_dtcs: Incomplete stored DTC response: vehicle reports 2 code\(s\), received 1, then 1/],
    ['a refusal that does not mean "not supported"', '7F0322', /Unexpected answer from 7E9: 7F0322/],
    ['a list without its length, which would name P0730 on an older car', '430730', /7E9 stored_dtcs: Incomplete DTC response/],
  ]) {
    const car = carWith({ '7E8': says({ stored: long }), '7E9': { ...says({ stored: ['P0730', 'P0715'] }), '03': stored } });
    const codes = await (await session(t, car))('read_dtcs');
    assert.equal(codes.isError, true, label);
    assert.match(codes.error, /^Not every control module could be read \(7E9 stored_dtcs: /, label);
    assert.match(codes.error, error, label);
    assert.match(codes.hint, /Read them again.*under modules/, label);
    assert.deepEqual(['stored_dtcs', 'pending_dtcs', 'mil_on', 'dtc_count'].filter(key => key in codes), [], `${label}: nothing that looks complete`);
    assert.deepEqual([codes.modules[0].stored_dtcs, 'errors' in codes.modules[0], Object.keys(codes.modules[1].errors)], [long, false, ['stored_dtcs']], label);
    assert.equal(codes.modules[1].pending_dtcs.length, 0, label);
  }
  // A line without its sender could belong to any module.
  const unnamed = await (await session(t, carWith({ '7E8': says({}), '7E9': { ...says({}), '07': { raw: ['7902470107 30'] } } })))('read_dtcs');
  assert.match(unnamed.error, /^Ambiguous response to "07": a line does not name its control module/);
  assert.match(unnamed.hint, /lost on the way/);
});

test('a car that sends fewer stored codes than it counts: read once more, and the same list twice is shown, but never as the whole one', async t => {
  const part = { ...ENGINE, ...says({ stored: ['P0420'], pending: ['P0171'], permanent: [] }), '0101': '410182076504' };
  const car = carWith({ '7E8': part });
  const call = await session(t, car, true);
  const codes = await call('read_dtcs');
  assert.deepEqual([codes.isError, codes.mil_on, codes.dtc_count, codes.stored_dtcs, codes.stored_dtcs_incomplete, codes.pending_dtcs, codes.modules], [false, true, 2, null, ['P0420'], ['P0171'], undefined]);
  assert.equal(codes.stored_dtcs_note, 'The car counts 2 stored codes (0101), but sent only 1 (03), twice the same. So stored_dtcs_incomplete is not the whole list. Say that the car counts more codes than it names, and that another scan tool or a workshop may be able to read the others.');
  assert.ok(codes.code_info.P0420);
  assert.deepEqual(requests(car), ['0101', '03', '07', '03']);
  // The report reads the sensors for the code that is known, and both languages say that it is not the only one.
  const report = await call('read_diagnostic_report');
  assert.equal(report.sections.read_dtcs.is_error, false);
  assert.ok(report.sections.read_live_data.data.added_for_codes.codes.includes('P0420'));
  assert.match(await call('format_diagnostic_report'), /- Stored codes: \*\*not complete\*\* \(the car counts 2, but sent only 1\): P0420 \(SAE\)\n/);
  assert.match(await call('format_diagnostic_report', { language: 'ja' }), /- 記録されたコード：\*\*一覧は不完全です\*\*（車が数えているのは2件、送られてきたのは1件）：P0420（SAE定義）\n/);
  // Compared with a report that holds the whole list, no code is called gone.
  part['03'] = '430204200171';
  await call('read_diagnostic_report');
  const { stored_dtcs, observations } = await call('compare_diagnostic_reports');
  assert.equal(stored_dtcs.status, 'unknown');
  assert.match(stored_dtcs.reason, /the list of stored codes in the earlier report is not complete/);
  assert.deepEqual(observations.filter(o => /P0420|P0171/.test(o)), []);
  // The request to clear codes still goes out once.
  part['03'] = '43010420';
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR; else process.env.OBD2MCP_ENABLE_CLEAR = old; });
  part['04'] = '44';
  assert.equal((await call('clear_dtcs', { confirm: true })).cleared, true);
  assert.equal(requests(car).filter(command => command === '04').length, 1);
});

test('a list that is short only once is read again: a line was lost, or the two reads are an error', async t => {
  const four = ['P0420', 'P0171', 'P0301', 'P0455'];
  const lines = listOf('43', four, false);
  const read = async (...lists) => {
    const car = carWith({ 10: { ...ENGINE, ...says({ stored: four, can: false }), '03': n => lists[Math.min(n, lists.length) - 1] } });
    return { ...(await (await session(t, car))('read_dtcs')), sent: requests(car) };
  };
  const again = await read(lines.slice(0, 1), lines);
  assert.deepEqual([again.stored_dtcs, again.stored_dtcs_note], [four, undefined]);
  assert.deepEqual(again.sent, ['0101', '03', '07', '03', '03'], 'four codes are two lines, which are read with headers as well');
  const other = await read(lines.slice(0, 1), lines.slice(1));
  assert.match(other.error, /^Incomplete stored DTC response: vehicle reports 4 code\(s\), received 3, then 1$/);
  assert.match(other.hint, /Read again/);
});

test('several modules, and one sends fewer stored codes than it counts: its list and that of the car are marked', async t => {
  const call = await session(t, carWith({ '7E8': says({ stored: ['P0420'] }), '7E9': { ...says({ stored: ['P0730', 'P0715'] }), '03': '43010730' } }));
  const report = await call('read_diagnostic_report', { pids: ['rpm'] });
  const { data, is_error } = report.sections.read_dtcs;
  assert.deepEqual([is_error, data.dtc_count, data.stored_dtcs, data.stored_dtcs_incomplete], [false, 3, null, ['P0420', 'P0730']]);
  assert.deepEqual(data.modules.map(m => [m.address, m.dtc_count, m.stored_dtcs, m.stored_dtcs_incomplete]), [['7E8', 1, ['P0420'], undefined], ['7E9', 2, null, ['P0730']]]);
  assert.match(data.stored_dtcs_note, /^7E9 counts 2 stored codes \(0101\), but sent only 1 \(03\), twice the same\./);
  const [english, japanese] = [await call('format_diagnostic_report'), await call('format_diagnostic_report', { language: 'ja' })];
  assert.match(english, /- Stored codes: \*\*not complete\*\* \(a control module counts more codes than it sent\): P0420 \(SAE\), P0730 \(SAE\)\n/);
  assert.match(english, /  - 7E8 \(usually the engine\): light on; stored P0420; pending none\n  - 7E9 \(usually the transmission\): light on; stored P0730 \(only 1 of 2\); pending none/);
  assert.match(japanese, /- 記録されたコード：\*\*一覧は不完全です\*\*（数えている件数より少ないコードしか送ってこない制御ユニットがあります）：P0420（SAE定義）、P0730（SAE定義）\n/);
  assert.match(japanese, /  - 7E9（通常は変速機）：警告灯 点灯／記録 P0730（2件中1件のみ）／保留中 なし/);
});

test('an older car: a list with codes is read twice for every module, and a line that is missing once is an error', async t => {
  const stored = ['P0420', 'P0171', 'P0301', 'P0455', 'P0128', 'P0300', 'P0113'];
  const lines = listOf('43', stored, false);
  const engine = says({ stored, can: false });
  const car = carWith({ 10: engine, 18: says({ stored: ['P0730'], can: false }) });
  const codes = await (await session(t, car))('read_dtcs');
  assert.deepEqual(codes.modules.map(m => m.stored_dtcs), [stored, ['P0730']]);
  assert.deepEqual(requests(car), ['0101', '0101', '03', '03', '07']);
  // Another module's refusal says nothing about the list, also when it comes first.
  const refusing = carWith({ 10: engine, 18: { '0101': '7F0111', '03': '7F0311', '07': '7F0711' } }, { reversed: () => true });
  assert.deepEqual((await (await session(t, refusing))('read_dtcs')).stored_dtcs, stored);
  for (const lost of [1, 2]) {
    const read = await (await session(t, carWith({ 10: { ...engine, '03': n => (n === lost ? lines.slice(1) : lines), '0101': '410100076504' }, 18: says({ stored: ['P0730'], can: false }) })))('read_dtcs');
    assert.match(read.error ?? '', /^Ambiguous response to "03": a second read with headers did not match/, `read ${lost}`);
    assert.match(read.hint, /did not give the same answer twice/);
  }
  // Of two lines, one that is left looks like a complete list of one code.
  const four = listOf('43', stored.slice(0, 4), false);
  const half = await (await session(t, carWith({ 10: { ...says({ stored: [], can: false }), '03': n => (n === 1 ? four.slice(1) : four), '0101': '410100076504' }, 18: says({ can: false }) })))('read_dtcs');
  assert.match(half.error ?? '', /^Ambiguous response to "03": a second read with headers did not match/);
  // Which modules the car has is known even when the two reads differ: a silent one is then unknown, not "no codes".
  const call = await session(t, carWith({ 10: { ...engine, '0101': '410100076504', '03': n => (n === 1 ? lines.slice(1) : lines) }, 18: { ...says({ stored: ['P0730'], can: false }), '0101': undefined, '07': undefined } }));
  assert.match((await call('read_dtcs')).error, /did not match/);
  const next = await call('read_dtcs');
  assert.deepEqual([next.stored_dtcs, next.pending_dtcs, next.mil_on, next.modules[1].pending_dtcs], [[...stored, 'P0730'], null, null, null]);
  // A line that is not filled up with zeros is whole if its checksum is right. Otherwise its end was cut off.
  const short = { 10: { ...says({ can: false }), '0101': '410181076504', '03': '430420' }, 18: { ...says({ can: false }), '0101': '410101076504', '03': '430730' } };
  assert.deepEqual((await (await session(t, carWith(short)))('read_dtcs')).stored_dtcs, ['P0420', 'P0730']);
  const cut = await (await session(t, carWith({ ...short, 18: { ...short[18], '03': { raw: ['486B18430730071507'] } } })))('read_dtcs');
  assert.match(cut.error, /18 stored_dtcs: Incomplete answer from 18/);
  // One module whose lines arrived damaged: a second read would not tell more.
  for (const [tool, command, damaged] of [['read_permanent_dtcs', '0A', ['4A042001710301', '4A04550128', '4A030001130000']], ['read_vin', '0902', ['49020100000031', '49020248474643', '490']]]) {
    const car = carWith({ 10: { [command]: { raw: damaged } } });
    assert.match((await (await session(t, car))(tool)).error, new RegExp(`^Ambiguous or invalid response to "${command}"`));
    assert.deepEqual(requests(car), ['0100', command]);
  }
});

test('long lists of two modules, mixed line by line and in any order', async t => {
  const [a, b] = [['P0420', 'P0171', 'P0301', 'P0455', 'P0128', 'P0300', 'P0113'], ['P0730', 'P0715', 'P0720', 'P0750']];
  const car = carWith({ '7E8': says({ stored: a, pending: b }), '7E9': says({ stored: b, pending: a }) }, { reversed: (command, read) => read % 2 === (command === '0101' ? 0 : 1) });
  const call = await session(t, car);
  for (let i = 0; i < 2; i++) {
    const codes = await call('read_dtcs');
    assert.deepEqual(codes.modules.map(m => [m.address, m.stored_dtcs, m.pending_dtcs]), [['7E8', a, b], ['7E9', b, a]], codes.error);
    assert.deepEqual(codes.stored_dtcs, [...a, ...b]);
  }
});

test('a module that stays silent on the second read is an error at first and visible as unknown later', async t => {
  let silent = true;
  const gearbox = says({ stored: ['P0730'] });
  const call = await session(t, carWith({ '7E8': says({}), '7E9': { ...gearbox, '0101': read => (read === 2 && silent ? null : gearbox['0101']), '03': read => (read > 1 && read < 6 ? null : gearbox['03']) } }));
  const first = await call('read_dtcs');
  assert.match(first.error, /^Ambiguous response to "0101": a second read with headers did not match/);
  assert.match(first.hint, /Read again/);
  silent = false;
  assert.deepEqual((await call('read_dtcs')).stored_dtcs, ['P0730']);
  // Known by now, so its silence is not "no codes": it counts one, but does not name it.
  const later = await call('read_dtcs');
  assert.deepEqual([later.stored_dtcs, later.stored_dtcs_incomplete, later.modules.map(m => [m.stored_dtcs, m.stored_dtcs_incomplete])], [null, [], [[[], undefined], [null, []]]]);
  assert.match(later.stored_dtcs_note, /^7E9 counts 1 stored code \(0101\), but sent none \(03\), twice the same\./);
  // A silence that does not last costs one request more.
  assert.deepEqual((await call('read_dtcs')).stored_dtcs, ['P0730']);
});

test('a loss of exactly one line does not put what one module says behind the address of another', async t => {
  // With 11-bit addresses a line has 20 characters with its end, as many as a Bluetooth LE packet.
  for (const [ids, size] of [[['7E8', '7E9'], 20], [['18DAF110', '18DAF118'], 25]]) {
    for (const [engine, gearbox] of [[['P0301', 'P0302'], []], [[], ['P0730']], [['P0301'], ['P0730', 'P0740', 'U0100']]]) {
      const frame = codes => `420200${codes.length ? codeBytes(codes.slice(0, 1)) : '0000'}`;
      const module = codes => says({ stored: codes, permanent: codes, '0100': '410080000001', '020200': frame(codes) });
      const newCar = async first => {
        const car = carWith({ [ids[0]]: module(engine), [ids[1]]: module(gearbox) }), call = await session(t, car);
        await call(...first); // from now on, the modules are known: from 0101, or only from 0100 (findCar)
        return { car, call };
      };
      // The loss comes when the permanent codes and the freeze frame are read for the first time, as in a report.
      for (const first of [['read_dtcs'], ['read_live_data', { pids: ['rpm'] }]]) for (const [tool, command] of [['read_dtcs', '0101'], ['read_dtcs', '03'], ['read_dtcs', '07'], ['read_permanent_dtcs', '0A'], ['read_freeze_frame', '020200']]) {
        const whole = await (await newCar(first)).call(tool);
        for (let at = 0; at < 2 * size; at++) {
          const { car, call } = await newCar(first), send = car.sendRaw, before = requests(car).length;
          let lost = false;
          car.sendRaw = async sent => {
            const text = await send(sent);
            if (sent !== command || lost) return text;
            lost = true;
            return text.slice(0, at) + text.slice(at + size);
          };
          const again = await call(tool);
          const said = result => (tool === 'read_freeze_frame' ? result.freeze_frame : result);
          if (!again.isError) assert.deepEqual(said(again), said(whole), `${command} after ${first[0]}, ${size} characters lost at ${at}`);
          assert.ok(requests(car).slice(before).filter(sent => sent === command).length <= 2, 'the request is repeated at most once');
        }
      }
    }
  }
});

test('when a later request is the first that several modules answer, the earlier ones are read again to learn who sent them', async t => {
  const engine = says({ stored: ['P0420'] });
  for (const [quiet, expected] of [[['0101'], ['0101', '03', '03', '07', '0101']], [['0101', '03'], ['0101', '03', '07', '07', '03', '0101']]]) {
    const gearbox = says({ pending: ['P0730'] });
    for (const command of quiet) gearbox[command] = undefined;
    const car = carWith({ '7E8': engine, '7E9': gearbox });
    const codes = await (await session(t, car))('read_dtcs');
    assert.deepEqual([codes.modules[0].stored_dtcs, codes.modules[1].stored_dtcs, codes.pending_dtcs, codes.mil_on], [['P0420'], quiet.includes('03') ? null : [], ['P0730'], true], codes.error);
    assert.equal(codes.modules[1].mil_on, null);
    assert.deepEqual(requests(car), expected);
  }
});

test('live data, supported sensors, freeze frame, readiness and VIN are those of the engine module, by name', async t => {
  const car = carWith({
    '7E9': { ...says({ stored: ['P0730'], monitors: '010100' }), ...GEARBOX, '020200': '4202000730', '0149': '414980', '0902': ENGINE['0902'].replace(/32$/, '33') },
    '7E8': { ...says({ stored: ['P0420'], light: false }), ...ENGINE, '020200': '4202000420', '020C00': '420C001F40' },
  });
  const call = await session(t, car);
  const live = (await call('read_live_data', { pids: ['coolant_temp', 'rpm', 'vehicle_speed', 'accelerator_pedal'] })).live_data;
  assert.deepEqual([live.rpm, live.coolant_temp, live.vehicle_speed], [{ value: 750, unit: 'rpm', module: '7E8' }, { value: 83, unit: 'degC', module: '7E8' }, { value: 0, unit: 'km/h', module: '7E8' }]);
  assert.equal(live.accelerator_pedal.module, '7E9', 'a value that only another module has is not hidden, and not passed off as the engine\'s');
  const watched = await call('watch_live_data', { pids: ['coolant_temp'], seconds: 5, interval_seconds: 5 });
  assert.deepEqual([watched.summary.coolant_temp.module, watched.summary.coolant_temp.max], ['7E8', 83]);
  const supported = await call('read_supported_pids');
  assert.deepEqual([supported.module, supported.supported_sensor_names.includes('rpm'), supported.blocks[0].supported_pids.length], ['7E8', true, 10]);
  const frame = await call('read_freeze_frame');
  assert.deepEqual([frame.freeze_frame, frame.module, frame.other_modules], [{ dtc: 'P0420', conditions: { rpm: { value: 2000, unit: 'rpm' } } }, '7E8', [{ address: '7E9', usual_role: 'transmission', dtc: 'P0730' }]]);
  const readiness = await call('read_readiness');
  assert.deepEqual([readiness.module, readiness.mil_on, readiness.readiness_monitors.oxygen_sensor, readiness.supported_count], ['7E8', true, 'complete', 7]);
  assert.deepEqual(readiness.modules, [{ address: '7E8', usual_role: 'engine', mil_on: false, reports_monitors: true }, { address: '7E9', usual_role: 'transmission', mil_on: true, reports_monitors: true }]);
  assert.match(readiness.note, /values are those of 7E8/);
  assert.equal(readiness.engine_type, null, 'neither module reports a fuel or an ignition timing');
  const vin = await call('read_vin');
  assert.deepEqual([vin.vin, vin.module], ['1HGFC2F56GA000042', '7E8']);
  assert.match(vin.note, /answer of 7E9 .* different/);
  // The same addresses as in read_ecu_info, which leaves the headers on.
  assert.deepEqual(car.sent.filter(command => /^ATH/.test(command)), ['ATH0', 'ATH1']);
});

test('no other module stands in when the engine does not answer', async t => {
  const missing = new Set();
  const engine = { ...says({}), ...ENGINE, '020200': '4202000000' };
  const quiet = Object.fromEntries(Object.entries(engine).map(([command, answer]) => [command, () => (missing.has(command) ? null : answer)]));
  const call = await session(t, carWith({ '7E8': quiet, '7E9': { ...says({ monitors: '000000' }), ...GEARBOX, '020200': '4202000730' } }));
  assert.equal((await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp.value, 83);
  assert.equal((await call('read_dtcs')).isError, false);
  assert.match((await call('read_freeze_frame')).note, /^No freeze frame stored in control module 7E8\. See other_modules\./);
  for (const command of ['0105', '0100', '0101', '020200']) missing.add(command);
  assert.match((await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp.error, /^No data/, 'the engine has answered this before');
  assert.deepEqual((await call('read_supported_pids')).supported_sensor_names, []);
  assert.match((await call('read_readiness')).error, /^Engine module 7E8 returned NO DATA for "0101"/);
  const frame = await call('read_freeze_frame');
  assert.deepEqual([frame.freeze_frame, frame.other_modules[0].dtc], [null, 'P0730']);
  assert.match(frame.note, /does not confirm that no frame is stored/);
});

test('a damaged line that seems to come from a module the car does not have is an error, not "no data" from the engine', async t => {
  let damaged = false;
  // Only the engine answers these three. One character of its address is lost: 18DAF110 03 41 ... reads like 18DAF100 34 1...
  const often = message => () => (damaged ? { raw: printed('18DAF110', message, true).map(line => line.replace('F110', 'F10')) } : message);
  const engine = { ...says({ stored: ['P0420'] }), ...ENGINE, '0105': often('41057B'), '0141': often('414100076504'), '020200': '4202000420', '020500': often('4205007B'), '020C00': '420C001F40' };
  const other = { ...says({}), ...GEARBOX, '0105': undefined };
  const call = await session(t, carWith({ '18DAF110': engine, '18DAF118': other }));
  const coolant = async () => (await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp;
  const frame = async () => (await call('read_freeze_frame')).freeze_frame.conditions;
  assert.equal((await call('read_dtcs')).isError, false);
  assert.deepEqual([(await coolant()).value, (await frame()).coolant_temp.value, (await call('read_readiness')).this_drive_cycle.enabled_count > 0], [83, 83, true]);
  damaged = true;
  assert.match((await coolant()).error, /^Invalid response to "0105"/);
  assert.match((await frame()).coolant_temp.error, /^Invalid response to "020500"/, 'not left out like a value that the car did not store');
  assert.equal((await frame()).rpm.value, 2000);
  const readiness = await call('read_readiness');
  assert.equal(readiness.this_drive_cycle, null);
  assert.match(readiness.this_drive_cycle_error, /^Invalid response to "0141"/, 'the car did answer');
  // A damaged answer of a module that the car has says nothing about the engine, which is silent here.
  engine['020500'] = undefined;
  other['020500'] = () => ({ raw: ['18DAF118044205007BAA'] });
  assert.deepEqual(await frame(), { rpm: { value: 2000, unit: 'rpm' } });
});

test('when it is not clear which module is the engine, single values are not chosen, but the codes of all are read', async t => {
  for (const [first, second] of [['7EA', '7EB'], ['10', '11'], ['40', '28']]) {
    const can = first.length === 3;
    const call = await session(t, carWith({ [first]: { ...says({ stored: ['P0420'], can }), ...ENGINE, '020200': '4202000420' }, [second]: { ...says({ stored: ['P0730'], can }), ...GEARBOX, '020200': '4202000730' } }));
    const names = [first, second].sort().join(', ');
    const live = (await call('read_live_data', { pids: ['rpm', 'coolant_temp'] })).live_data;
    assert.deepEqual([live.rpm.value, live.rpm.module ?? first], [750, first], 'only one module has it');
    assert.equal(live.coolant_temp.error, `Ambiguous response to "0105": 2 control modules answered (${names})`);
    for (const tool of ['read_readiness', 'read_freeze_frame', 'read_supported_pids']) {
      const result = await call(tool);
      assert.ok(result.isError && result.error.endsWith(`: 2 control modules answered (${names})`), `${tool} ${result.error}`);
      assert.match(result.hint, /do not show which one is the engine.*read_dtcs still shows the codes of every module/, tool);
    }
    assert.deepEqual((await call('read_dtcs')).modules.map(m => m.stored_dtcs[0]).sort(), ['P0420', 'P0730']);
  }
});

test('older cars whose addresses do not say which module is the engine: the only one with monitors of an engine is, and results say so', async t => {
  const [older, frame] = [{ can: false }, { '020200': '4202000420', '020C00': '420C001AF8' }];
  const engine = { ...says({ stored: ['P0420'], ...older }), ...ENGINE, '0100': '4100981B8010', ...frame };
  const gearbox = { ...says({ stored: ['P0730'], monitors: '040000', ...older }), ...GEARBOX, '020200': '4202000730' };
  for (const [first, second] of [['7A', '6E'], ['01', '1A'], ['11', '10']]) {
    const car = carWith({ [first]: engine, [second]: gearbox });
    const call = await session(t, car);
    // 0101 is asked for in addition only when a value needs it and it was not read before.
    const supported = await call('read_supported_pids');
    assert.deepEqual([supported.isError, supported.complete, supported.module, supported.engine_module.address], [false, true, first, first]);
    assert.match(supported.engine_module.known_by, /monitors.*\(0101\)/);
    assert.deepEqual(requests(car), ['0100', '0100', '0101']);
    const values = { coolant_temp: { value: 83, unit: 'degC', module: first }, vehicle_speed: { value: 0, unit: 'km/h', module: first } };
    assert.deepEqual((await call('read_live_data', { pids: Object.keys(values) })).live_data, values);
    assert.deepEqual(requests(car).slice(3), ['0105', '010D']);
    const readiness = await call('read_readiness');
    assert.deepEqual([readiness.module, readiness.readiness_monitors.misfire, readiness.engine_module.address], [first, 'complete', first]);
    const { freeze_frame, module, other_modules } = await call('read_freeze_frame');
    assert.deepEqual([freeze_frame.dtc, freeze_frame.conditions.rpm.value, module, other_modules.map(m => m.dtc)], ['P0420', 1726, first, ['P0730']]);
    const codes = await call('read_dtcs');
    assert.deepEqual([codes.modules.length, codes.engine_module.address], [2, first]);
    for (const tool of ['connection_status', 'read_battery_voltage']) assert.ok(!('engine_module' in await call(tool)), `${tool} says nothing about modules`);
    // What was learned about one car is not used for the next.
    [car.modules[first], car.modules[second]] = [gearbox, engine];
    await call('reconnect');
    assert.equal((await call('read_supported_pids')).module, second);
  }
  // An address that shows the engine is enough.
  const usual = carWith({ 10: engine, 18: gearbox });
  const ask = await session(t, usual);
  assert.equal((await ask('read_supported_pids')).module, '10');
  assert.deepEqual(requests(usual), ['0100', '0100']);
  assert.ok(!('engine_module' in await ask('read_readiness')));
  // Codes are read from all modules and need no engine. But when they are the first thing of a session, the adapter looks for the
  // car with 0100 before. That is a value of the engine, so it is settled at once which module that is: one request more (0101).
  const car = carWith({ '7A': { ...engine, ...says({ permanent: ['P0420'], ...older }) }, '6E': { ...gearbox, ...says({ permanent: [], monitors: '040000', ...older }) } });
  const call = await session(t, car);
  await call('read_permanent_dtcs');
  assert.deepEqual(requests(car), ['0100', '0100', '0101', '0A', '0A']);
  const report = await call('read_diagnostic_report', { pids: ['coolant_temp'] });
  assert.deepEqual([report.engine_module.address, JSON.stringify(report).match(/engine_module/g).length], ['7A', 1], 'once for the whole report');
  assert.match(await call('format_diagnostic_report'), /\n  - 6E: light off; .*\n  - 7A: light off; .*\n  - 7A is taken as the engine: no other module lists monitors of an engine\.\n\n[^]*- Read from 7A\. The monitors of 6E are not shown here\./);
  assert.match(await call('format_diagnostic_report', { language: 'ja' }), /\n  - 7Aをエンジンとみなしています（エンジンのモニターがあるのは、このユニットだけです）。\n/);
  assert.doesNotMatch(renderReport({ ...report, sections: {} }), /7A/, 'not without the list to which it belongs');
});

test('after a pause it is asked again which module is the engine: an adapter with USB power can be in another car', async t => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const engine = { ...says({ permanent: ['P0420'], can: false }), ...ENGINE }, gearbox = { ...says({ permanent: [], monitors: '040000', can: false }), ...GEARBOX, '0104': '410480' };
  const car = carWith({ '7A': engine, '6E': gearbox });
  const call = await session(t, car);
  const coolant = async () => {
    car.sent.length = 0;
    const { live_data: { coolant_temp }, engine_module } = await call('read_live_data', { pids: ['coolant_temp'] });
    return [coolant_temp.value, coolant_temp.module, engine_module?.address, requests(car).join(' ')];
  };
  assert.deepEqual(await coolant(), [83, '7A', '7A', '0100 0100 0101 0105']);
  clock += 10000;
  assert.deepEqual(await coolant(), [83, '7A', '7A', '0105'], 'nobody moves an adapter in ten seconds');
  clock += 10001;
  car.sent.length = 0;
  assert.deepEqual((await call('read_permanent_dtcs')).permanent_dtcs, ['P0420']);
  assert.deepEqual(requests(car), ['0A', '0A'], 'codes are read from all modules, so nothing is asked for in addition');
  clock += 10001;
  Object.assign(car.modules, { '7A': gearbox, '6E': engine });
  assert.deepEqual(await coolant(), [83, '6E', '6E', '0105 0101'], 'the same addresses, but the other way round');
  clock += 10001;
  delete car.modules['7A'];
  car.modules['6E'] = { ...engine, '0105': '41055A' };
  // The other module of the last car is missing now, so 0101 is sent once more.
  assert.deepEqual(await coolant(), [50, '6E', undefined, '0105 0101 0101'], 'one module, whose address was that of a gearbox');
  // An engine that is silent just after the pause: the gearbox does not stand in for it.
  Object.assign(car.modules, { '7A': { ...engine, '0101': undefined, '0100': undefined }, '6E': gearbox });
  clock += 10001;
  assert.match((await call('read_readiness')).error, /^Module 7A, which can be the engine, returned NO DATA for "0101"/);
  assert.match((await call('read_supported_pids')).error, /^No data/);
  assert.deepEqual((await call('read_dtcs')).modules.map(m => [m.address, m.mil_on]), [['6E', false], ['7A', null]]);
  assert.equal((await call('read_live_data', { pids: ['engine_load'] })).live_data.engine_load.module, '6E', 'a live value has its name');
});

test('the monitors do not decide which module is the engine when anything about it is unclear', async t => {
  const status = (monitors, can = false) => ({ ...says({ monitors, can }), ...ENGINE });
  for (const [label, modules, asked] of [
    ['no module lists any', { '7A': status('040000'), '6E': status('040000') }, true],
    ['two modules do', { '7A': status('076504'), '6E': status('048000') }, true],
    ['one module does not say it', { '7A': status('076504'), '6E': { ...status('040000'), '0101': undefined } }, true],
    ['the answer of one module lost a byte', { '7A': status('076504'), '6E': status('0400') }, true],
    ['on CAN an engine has its usual address, so it has not answered', { '7EA': status('076504', true), '7EB': status('040000', true) }, false],
  ]) {
    const car = carWith(modules);
    const call = await session(t, car);
    const [supported, readiness] = [await call('read_supported_pids'), await call('read_readiness')];
    assert.match(supported.error, /^Ambiguous response to "0100": 2 control modules answered/, label);
    assert.match((await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp.error, /2 control modules answered/, label);
    // An answer that only one module gives is shown with its name, as before.
    assert.equal(readiness.error?.replace(/:.*/, ''), modules['6E'] && !modules['6E']['0101'] ? undefined : 'Ambiguous response to "0101"', label);
    for (const result of [supported, readiness, await call('read_dtcs')]) assert.ok(!('engine_module' in result), label);
    // Once before the first value, and once by read_readiness and read_dtcs. Once more in the session if a module never says anything to it.
    const silent = Object.values(modules).some(answers => !answers['0101']);
    assert.equal(requests(car).filter(command => command === '0101').length, (asked ? 3 : 2) + (silent ? 1 : 0), label);
  }
  // When it brings nothing, it is not asked for again with every value.
  const car = carWith({ '7A': { ...status('076504'), '0101': undefined }, '6E': { ...status('040000'), '0101': undefined } });
  const { live_data } = await (await session(t, car))('read_live_data', { pids: ['coolant_temp', 'rpm', 'vehicle_speed'] });
  assert.ok(Object.values(live_data).every(value => /2 control modules answered/.test(value.error)));
  assert.deepEqual(requests(car), ['0100', '0100', '0101', '0105', '010C', '010D']);
  // On CAN, an answer that only one module gives is shown with its name, whatever it lists.
  const newer = await session(t, carWith({ '7EA': status('040000', true), '7EB': { ...status('076504', true), '0101': undefined } }));
  await newer('read_live_data', { pids: ['coolant_temp'] });
  assert.equal((await newer('read_readiness')).module, '7EA');
});

test('the first read with headers: a frame that lost characters is an error, not another value or "no codes"', async t => {
  for (const [tool, args, command, module, damaged, values] of [
    ['read_permanent_dtcs', {}, '0A', '7E9', '7E9044A0107AA', result => result.permanent_dtcs], // P0730 would become P07AA
    ['read_permanent_dtcs', {}, '0A', '7E8', '7E8044A010000', result => result.permanent_dtcs], // P0420 would become an empty list
    ['read_live_data', { pids: ['rpm'] }, '010C', '7E8', '7E804410C0BAA', result => result.live_data?.rpm.value], // 750 rpm would become 746.5
  ]) {
    // Without an answer to 0100, this is also the first request that both modules answer.
    const modules = { '7E8': { ...ENGINE, '0100': undefined, ...says({ permanent: ['P0420'] }) }, '7E9': { ...ENGINE, '0100': undefined, ...says({ permanent: ['P0730'] }) } };
    const whole = modules[module][command];
    modules[module][command] = read => (read === 2 ? { raw: [damaged] } : whole);
    const call = await session(t, carWith(modules));
    const first = await call(tool, args);
    assert.equal(values(first), undefined, damaged);
    assert.match(first.error ?? first.live_data.rpm.error, /a second read with headers did not match/, damaged);
    assert.deepEqual(values(await call(tool, args)), command === '0A' ? ['P0420', 'P0730'] : 750);
  }
});

test('an adapter that shows no headers, or does not know ATH1: an error as before, and not every request is sent twice', async t => {
  for (const [answer, expected] of [['OK\r', ['0101', '0101', '0101', '010C', '0105']], ['?\r', ['0101', '0101', '010C', '0105']]]) {
    const car = carWith({ '7E8': { ...says({ stored: ['P0420'] }), ...ENGINE }, '7E9': { ...says({}), ...GEARBOX } }, { ignoresHeaders: true });
    const send = car.sendRaw;
    car.sendRaw = async command => { const usual = await send(command); return command === 'ATH1' ? answer : usual; };
    const call = await session(t, car);
    for (let i = 0; i < 2; i++) {
      const codes = await call('read_dtcs');
      assert.match(codes.error, /^Ambiguous or invalid response to "0101": 410181076504 \| 410100076504$/);
      assert.match(codes.hint, /More than one control module.*does not show which line is whose/);
    }
    const live = (await call('read_live_data', { pids: ['rpm', 'coolant_temp'] })).live_data;
    assert.equal(live.rpm.value, 750);
    assert.match(live.coolant_temp.error, /^Ambiguous or invalid response to "0105"/);
    assert.deepEqual(requests(car), expected);
    assert.deepEqual([...new Set(car.sent.slice(car.sent.indexOf('ATH1')).filter(command => /^ATH/.test(command)))], ['ATH1', 'ATH0'], 'headers are turned off again');
  }
});

test('two modules, a long answer among them, and an adapter that names neither: the error says so, and does not advise to read again', async t => {
  for (const gearbox of [['P0740', 'P0730', 'P0720'], ['P0740']]) {
    const car = carWith({ '7E8': says({ stored: ['P0171', 'P0113', 'P0455'] }), '7E9': { '03': says({ stored: gearbox })['03'] } }, { ignoresHeaders: true });
    const { error, hint } = await (await session(t, car))('read_dtcs');
    assert.equal(error, 'Ambiguous multi-frame response to "03": more than one answer, and the adapter does not name the control modules');
    assert.match(hint, /^More than one control module/);
  }
});

test('after the adapter has restarted, headers are turned on again', async t => {
  const car = carWith({ '7E8': says({ stored: ['P0420'] }), '7E9': says({ stored: ['P0730'] }) });
  const call = await session(t, car);
  await call('read_dtcs');
  car.headers = false;
  const from = car.sent.length;
  assert.deepEqual((await call('read_dtcs')).stored_dtcs, ['P0420', 'P0730']);
  assert.deepEqual(car.sent.slice(from), ['0101', 'ATH1', '0101', '03', '07']);
  // A new start forgets the modules: it can be another car.
  delete car.modules['7E9'];
  await call('reconnect');
  const other = await call('read_dtcs');
  assert.deepEqual([other.stored_dtcs, 'modules' in other], [['P0420'], false]);
  // Without headers, a line of codes of an older car can look as if it had some: 4A 01 33 is no header here.
  const older = carWith({ 10: says({ permanent: ['P0133', 'C0A01'], can: false }), 18: says({ permanent: [], can: false }) });
  const read = await session(t, older);
  await read('read_dtcs');
  older.headers = false;
  assert.deepEqual((await read('read_permanent_dtcs')).modules.map(m => [m.address, m.permanent_dtcs]), [['10', ['P0133', 'C0A01']], ['18', []]]);
});

test('the OK to ATH1 arrives damaged: the headers do not stay on unnoticed, so the next reading works', async t => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR; else process.env.OBD2MCP_ENABLE_CLEAR = old; });
  for (const [tool, args] of [['clear_dtcs', { confirm: true }], ['read_ecu_info']]) {
    const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'] }), '04': '44' } });
    const send = car.sendRaw;
    let damaged = false;
    car.sendRaw = async command => { const answer = await send(command); if (command !== 'ATH1' || damaged) return answer; damaged = true; return 'O\r\r'; };
    const call = await session(t, car, true);
    await call(tool, args);
    assert.deepEqual([damaged, car.headers, requests(car).filter(command => command === '04').length], [true, false, tool === 'clear_dtcs' ? 1 : 0]);
    const { error, stored_dtcs } = await call('read_dtcs');
    assert.deepEqual([error, stored_dtcs], [undefined, ['P0420']], tool);
  }
});

test('what an older car has shown about the size of its lines does not hide a loss in the next car', async t => {
  const codes = ['P0171', 'P0113', 'P0455', 'P0301', 'P0174'];
  let lose = false;
  const damage = (text, command) => { if (!lose || command !== '03') return text; lose = false; return text.replace('0455', '55'); };
  const car = carWith({ 10: { ...ENGINE, ...says({ stored: ['P0420'], can: false }) } }, { damage });
  const call = await session(t, car);
  await call('read_dtcs');
  // The adapter goes to a car with CAN without a new connection. That car does not fill up a short list.
  delete car.modules[10];
  car.modules['7E8'] = { ...ENGINE, ...says({ stored: codes, pending: ['P0455'] }) };
  assert.deepEqual((await call('read_dtcs')).stored_dtcs, codes);
  lose = true; // two characters of a frame are lost, and filler would take their place
  assert.deepEqual([(await call('read_dtcs')).stored_dtcs, lose], [codes, false]);
});

test('codes are cleared only when every module confirms it, and the request is never sent twice', async t => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR; else process.env.OBD2MCP_ENABLE_CLEAR = old; });
  const silent = /^Not every control module confirmed "04": no answer from 7E9; confirmed by 7E8$/;
  // Which modules there are is asked right before (0101), so it does not matter what was read until then.
  for (const [answer, error, before = call => call('read_dtcs')] of [
    ['44', null],
    [undefined, silent],
    ['7F0422', /^Not every control module confirmed "04": Unexpected answer from 7E9: 7F0422; confirmed by 7E8$/],
    ['7F0411', /Unexpected answer from 7E9: 7F0411/],
    ['44', null, () => {}],
    [undefined, silent, () => {}],
    [undefined, silent, call => call('read_live_data', { pids: ['rpm'] })],
    ['44', null, async (call, car) => { await call('read_dtcs'); car.headers = false; }], // the adapter has restarted
    ['44', /^Ambiguous response to "04": the adapter does not name the control modules/, (call, car) => { // it restarts right before 04
      const send = car.sendRaw;
      car.sendRaw = command => { if (command === '04') car.headers = false; return send(command); };
    }],
    ['44', null, (call, car) => { car.modules['7E8']['0101'] = car.modules['7E9']['0101'] = undefined; }], // both confirm by name
  ]) {
    const car = carWith({ '7E8': { ...says({ stored: ['P0420'] }), '010C': ENGINE['010C'], '04': '44' }, '7E9': { ...says({ stored: ['P0730'] }), '010C': ENGINE['010C'], '04': answer } });
    const call = await session(t, car, true);
    await before(call, car);
    const cleared = await call('clear_dtcs', { confirm: true });
    assert.equal(cleared.cleared, error ? undefined : true, cleared.error);
    if (error) {
      assert.match(cleared.error, error);
      assert.match(cleared.hint, /^It is not certain whether the codes were cleared/);
    } else assert.deepEqual(cleared.modules, ['7E8', '7E9']);
    assert.equal(requests(car).filter(command => command === '04').length, 1);
  }
});

test('a report on such a car: two requests more, the modules by name in English and Japanese, and a fair comparison', async t => {
  const engine = { ...says({ stored: ['P0730'], permanent: [] }), ...ENGINE, '020200': '4202000000' };
  const gearbox = { ...says({ stored: ['P0715'] }), ...GEARBOX, '020200': '4202000715', '0149': '414980' };
  const [one, two] = [carWith({ '7E8': engine }), carWith({ '7E8': engine, '7E9': gearbox })];
  const [alone, call] = [await session(t, one), await session(t, two)];
  const before = await alone('read_diagnostic_report');
  const report = await call('read_diagnostic_report');
  assert.deepEqual(Object.values(report.sections).map(s => s.is_error), [false, false, false, false, false]);
  // One request to learn the names, and one for the permanent codes, about which the gearbox says nothing.
  assert.equal(requests(two).length, requests(one).length + 2);
  assert.equal(requests(two).filter(command => command === '0A').length, 2);
  assert.ok(!JSON.stringify(before).includes('module"'), 'a car with one module looks as before');
  const english = await call('format_diagnostic_report');
  assert.match(english, /- What each control module said:\n  - 7E8 \(usually the engine\): light on; stored P0730; pending none; permanent none\n  - 7E9 \(usually the transmission\): light on; stored P0715; pending none; permanent no answer\n/);
  assert.match(english, /Permanent codes.*: unknown, because not every control module answered/);
  assert.match(english, /No freeze frame stored in 7E8 \(usually the engine\); this does not cover the other control modules\.\n\n- 7E9 \(usually the transmission\) has a freeze frame for P0715; its values were not read/);
  assert.match(english, /- Read from 7E8 \(usually the engine\)\. The monitors of 7E9 \(usually the transmission\) are not shown here\./);
  const japanese = await call('format_diagnostic_report', { language: 'ja' });
  assert.match(japanese, /- 制御ユニットごとの応答：\n  - 7E8（通常はエンジン）：警告灯 点灯／記録 P0730／保留中 なし／消去しても残る なし\n  - 7E9（通常は変速機）：警告灯 点灯／記録 P0715／保留中 なし／消去しても残る 応答なし\n/);
  assert.match(japanese, /7E9（通常は変速機）には P0715 のフリーズフレームがあります/);
  assert.doesNotMatch(await alone('format_diagnostic_report'), /control module|7E8/);
  // Another module gave this value in the second report, with a counter of its own: no sign that codes were cleared.
  const distance = (module, value) => ({ ...report, sections: { ...report.sections, read_live_data: { is_error: false, data: { live_data: { distance_since_clear: { value, unit: 'km', ...(module ? { module } : {}) } } } } } });
  const counted = (...reports) => compareReports(...reports.map(report => ({ report })));
  for (const [earlierModule, laterModule] of [['7E8', '7E9'], [undefined, '7E9'], ['7E9', undefined], [undefined, '7EA']]) {
    const { live_data: { distance_since_clear: other }, observations: pairObservations } = counted(distance(earlierModule, 5000), distance(laterModule, 300));
    assert.deepEqual([other.earlier, other.later, other.change], [5000, 300, null]);
    assert.match(other.note, /different control modules/);
    assert.doesNotMatch(pairObservations.join(), /cleared/);
  }
  const missingOneSide = counted(distance(undefined, null), distance('7E9', 300));
  assert.deepEqual([missingOneSide.live_data.distance_since_clear.earlier, missingOneSide.live_data.distance_since_clear.later, missingOneSide.live_data.distance_since_clear.change], [null, 300, null]);
  assert.equal(missingOneSide.live_data.distance_since_clear.note, undefined);
  // A name in only one of the reports is no difference: the car may have named its modules only then.
  for (const module of ['7E8', undefined]) assert.match(counted(distance('7E8', 5000), distance(module, 300)).observations.join(), /distance_since_clear went down \(5000 to 300\)/);
  // End-to-end session comparison: unnamed engine report vs multi-module report where another module answers the counter.
  const singleEngine = { ...ENGINE, '0120': '412000030000', '0131': '41311388' };
  const dualEngine = { ...ENGINE, '0120': '412000010000' };
  const dualGearbox = { ...GEARBOX, '0120': '412000020000', '0131': '4131012C' };
  const r1 = await (await session(t, carWith({ '7E8': singleEngine })))('read_diagnostic_report', { pids: ['distance_since_clear'] });
  const r2 = await (await session(t, carWith({ '7E8': dualEngine, '7E9': dualGearbox })))('read_diagnostic_report', { pids: ['distance_since_clear'] });
  const comparedDual = compareReports({ report: r1 }, { report: r2 });
  assert.equal(comparedDual.live_data.distance_since_clear.change, null);
  assert.match(comparedDual.live_data.distance_since_clear.note, /different control modules/);
  assert.doesNotMatch(comparedDual.observations.join(), /cleared/);
  // The codes of a module that was silent in one report are neither new nor gone.
  const result = compareReports({ report: before }, { report });
  assert.deepEqual([result.stored_dtcs.status, result.stored_dtcs.reason], ['unknown', 'not the same control modules answered in both reports']);
  assert.equal(result.warning_light.status, 'unknown');
  assert.ok(!result.observations.some(text => /New stored code|warning light came on/.test(text)));
  const later = JSON.parse(JSON.stringify(report));
  later.sections.read_dtcs.data.stored_dtcs.push('P0720');
  assert.deepEqual(compareReports({ report }, { report: later }).stored_dtcs.new, ['P0720']);
  await call('read_diagnostic_report', { pids: ['rpm', 'accelerator_pedal'] });
  assert.match(await call('format_diagnostic_report'), /\| Engine RPM \| 750 rpm \|\n\| Accelerator pedal position D \| 50\.2% \(7E9\) \|/);
  // A report in which one module could not be read keeps what the others said, also in the text.
  gearbox['03'] = '7F0322';
  const partial = await call('read_diagnostic_report');
  assert.equal(partial.sections.read_dtcs.is_error, true);
  assert.match(await call('format_diagnostic_report'), /- Stored codes: not available \(Not every control module.*\n[^]*7E8 \(usually the engine\): light on; stored P0730; .*\n  - 7E9 \(usually the transmission\): light on; stored not available; pending none/);
});

test('a gearbox that keeps no codes: the first report names nobody, the second one only the engine, and they can be compared', async t => {
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'], permanent: [] }) }, '7E9': GEARBOX });
  const call = await session(t, car);
  await call('read_diagnostic_report');
  Object.assign(car.modules['7E8'], says({ permanent: [] }));
  await call('read_diagnostic_report');
  const { warning_light, stored_dtcs, permanent_dtcs } = await call('compare_diagnostic_reports');
  assert.deepEqual([warning_light.changed, stored_dtcs.gone, permanent_dtcs.status], [true, ['P0420'], 'compared']);
});

test('a module on CAN that keeps a code but never gives its status: one lost line of its list is noticed', async t => {
  let lose = false;
  const damage = (text, command) => { if (!lose || command !== '03') return text; lose = false; return text.split('\r').filter(line => !line.startsWith('7E9')).join('\r'); };
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'] }) }, '7E9': { ...GEARBOX, '03': says({ stored: ['P0730'] })['03'] } }, { damage });
  const call = await session(t, car);
  await call('read_live_data', { pids: ['coolant_temp'] });
  lose = true;
  assert.deepEqual([(await call('read_dtcs')).stored_dtcs, lose], [['P0420', 'P0730'], false]);
});

test('--check says how many control modules gave the codes', async () => {
  const text = await runCheck({ transport: carWith({ '7E8': { ...says({ stored: ['P0420'], permanent: [] }), ...ENGINE }, '7E9': { ...says({ permanent: [] }), ...GEARBOX } }), mock: false, kind: 'tcp', how: 'test' });
  assert.match(text, /\| Trouble codes \(03, 07\) \| OK: 1 stored, 0 pending, warning light on, from 2 control modules \|/);
  assert.match(text, /\| Permanent codes \(0A\) \| OK: 0 \|/);
});

test('the next step fits the reason', () => {
  assert.match(errorHint('Invalid response to "0105": Incomplete frame from 7E8'), /lost on the way/);
  assert.equal(errorHint('Invalid response to "0101": Unexpected answer from 7E8: 7F0122'), undefined);
});

test('one module that sends its answer twice, or an adapter whose headers look different, does not change the other readings', async t => {
  const call = await session(t, carWith({ '7E8': { ...says({}), ...ENGINE, '0105': ['41057B', '41057B'] } }));
  const { rpm, coolant_temp } = (await call('read_live_data', { pids: ['coolant_temp', 'rpm'] })).live_data;
  assert.equal(coolant_temp.error, 'Invalid response to "0105": More than one answer from 7E8');
  assert.deepEqual(rpm, { value: 750, unit: 'rpm' });
  // Lines with a data length code (ATD1) between address and frame are not understood, so headers are turned off again.
  const odd = carWith({ '7E8': { ...says({}), ...ENGINE }, '7E9': { ...says({}), ...GEARBOX } });
  const send = odd.sendRaw;
  odd.sendRaw = async command => (await send(command)).replace(/^(7E[89])/gm, '$18').replaceAll('\r7E8', '\r7E88').replaceAll('\r7E9', '\r7E98');
  // The same with lines of an older car without their checksum byte: one data byte would be taken for it.
  const older = carWith({ 10: { ...says({ can: false }), '010C': ENGINE['010C'] }, 18: says({ can: false }) });
  const sendOlder = older.sendRaw;
  older.sendRaw = async command => (await sendOlder(command)).replace(/^(486B.*)..$/gm, '$1');
  for (const car of [odd, older]) {
    const other = await session(t, car);
    assert.match((await other('read_dtcs')).error, /^Ambiguous response to "0101": a second read with headers did not match/);
    assert.equal((await other('read_live_data', { pids: ['rpm'] })).live_data.rpm.value, 750);
    assert.equal(car.sent.at(-2), 'ATH0');
  }
});

test('a scale that a car states for itself (PID 4F, 50) is that of the module which gave the value', async t => {
  const [with4F, without] = ['4140FED38C01', '41407ED08C01'];
  const turbo = { '0140': with4F, '0110': '41101000', '010B': '410B64', '014F': '414F04088023', '0150': '415064000000' };
  const read = async (modules, options) => {
    const car = carWith(modules, options);
    const call = await session(t, car);
    return { car, call, live: (await call('read_live_data', { pids: ['maf', 'intake_map'] })).live_data };
  };
  // Several modules answer only the second request. So the first one is sent again, to learn whose value it was.
  const engine = await read({ '7E8': turbo, '7E9': { '0140': without } });
  assert.deepEqual(engine.live, { maf: { value: 62.5, unit: 'g/s', module: '7E8' }, intake_map: { value: 137.25, unit: 'kPa', module: '7E8' } });
  assert.deepEqual(requests(engine.car), ['0100', '0110', '0140', '0140', '0110', '0150', '010B', '014F']);
  // The scale of another module is not used, also when the addresses do not show which one is the engine.
  const plain = { '0140': without, '0110': '41101000', '010B': '410B64' };
  for (const [first, second] of [['7E8', '7E9'], ['7EA', '7EB']]) {
    const { car, live } = await read({ [first]: plain, [second]: { '0140': with4F, '014F': turbo['014F'], '0150': turbo['0150'] } });
    assert.deepEqual([live.maf, live.intake_map], [{ value: 40.96, unit: 'g/s', module: first }, { value: 100, unit: 'kPa', module: first }]);
    assert.deepEqual(requests(car), ['0100', '0110', '0140', '0140', '0110', '010B'], 'and it is not even asked for');
  }
  // When no module has its own scale, nobody has to ask whose value it is.
  assert.deepEqual(requests((await read({ '7E8': plain, '7E9': { '0140': without } })).car), ['0100', '0110', '0140', '0140', '010B']);
  // An adapter that shows no headers: the list of two modules cannot be read, but the scale can.
  const [own, usual] = [await read({ '7E8': turbo, '7E9': { '0140': without } }, { ignoresHeaders: true }), await read({ '7E8': plain, '7E9': { '0140': without } }, { ignoresHeaders: true })];
  assert.deepEqual([own.live.maf.value, own.live.intake_map.value, usual.live.maf.value, usual.live.intake_map.value], [62.5, 137.25, 40.96, 100]);
  const from = usual.car.sent.length;
  await usual.call('read_live_data', { pids: ['maf', 'intake_map'] });
  assert.deepEqual(usual.car.sent.slice(from), ['0110', '010B'], 'and it is asked for only once');
  // Every request is answered by one module only, but not by the same one. Before a scale without a name is used, 0100, which
  // every module answers, shows that there are several. (Here they were silent when the car was looked for with it.)
  const [list, engineOnly] = [{ '0100': read => (read === 1 ? null : '4100983B0001') }, { '0110': '41101000', '010B': '410B64' }];
  const mixed = await read({ '7E8': { ...list, ...engineOnly }, '7E9': { ...list, '0140': with4F, '014F': turbo['014F'], '0150': turbo['0150'] } });
  assert.deepEqual([mixed.live.maf, mixed.live.intake_map], [{ value: 40.96, unit: 'g/s', module: '7E8' }, { value: 100, unit: 'kPa', module: '7E8' }]);
  assert.deepEqual(requests(mixed.car), ['0100', '0110', '0140', '0150', '0100', '0100', '0110', '0140', '010B']);
  // The second module answers only the request for the scale. And here each of the two has a scale of its own.
  const scale = kind => ({ '0140': with4F, '014F': turbo['014F'], '0150': `4150${kind}000000` });
  for (const [modules, module] of [[{ '7E8': turbo, '7E9': { '0150': '415032000000' } }, '7E8'], [{ '7E8': scale('32'), '7E9': { ...scale('64'), '0110': '41101000' } }, '7E9']]) {
    assert.deepEqual((await read(modules)).live.maf, { value: 62.5, unit: 'g/s', module });
  }
  // The gearbox answers nothing but the speed. What was read before that has no names, so it is asked for again, once.
  const speed = { '010D': '410D00' };
  const later = await read({ '7E8': { ...turbo, ...speed }, '7E9': speed });
  await later.call('read_live_data', { pids: ['vehicle_speed'] });
  const sent = later.car.sent.length;
  for (let i = 0; i < 2; i++) assert.deepEqual((await later.call('read_live_data', { pids: ['maf', 'intake_map'] })).live_data, engine.live);
  assert.deepEqual(later.car.sent.slice(sent), ['0110', '0140', '0150', '010B', '014F', '0110', '010B']);
});

test('older cars: a module that is silent about codes has none if it counts none itself, and each one only speaks for itself', async t => {
  const silent = more => ({ ...says({ can: false, ...more }), '03': undefined, '07': undefined });
  const read = async (engine, gearbox) => {
    const call = await session(t, carWith({ 10: engine, 18: gearbox }));
    const report = await call('read_diagnostic_report', { pids: ['rpm'] });
    return { codes: report.sections.read_dtcs, text: await call('format_diagnostic_report'), japanese: await call('format_diagnostic_report', { language: 'ja' }) };
  };
  const both = await read(silent(), silent());
  assert.deepEqual([both.codes.data.stored_dtcs, both.codes.data.pending_dtcs, both.codes.data.modules.map(m => m.stored_dtcs)], [[], null, [[], []]]);
  assert.match(both.codes.data.stored_dtcs_note, /^10, 18 sent no list of stored codes/);
  assert.match(both.text, /- Stored codes: none \(the car itself counts 0 codes; an older car may send no list when there are none\)\n- Pending codes.*: unknown, because not every control module answered\n/);
  assert.match(both.text, /  - 10 \(usually the engine\): light off; stored none; pending no answer/);
  assert.match(both.japanese, /- 記録されたコード：なし（車自身が数えているコードは0件です。.*）\n/);
  // The codes of the other module stay the codes of the car.
  const one = await read(says({ stored: ['P0420'], can: false }), silent());
  assert.deepEqual([one.codes.data.stored_dtcs, one.codes.data.modules[1].stored_dtcs], [['P0420'], []]);
  assert.match(one.codes.data.stored_dtcs_note, /^18 sent no list/);
  assert.match(one.text, /- Stored codes: P0420 \(SAE\)\n/);
  // A gearbox has no other monitor than "components".
  const { codes: { data: gearbox } } = await read(says({ can: false }), { ...silent(), '0101': '410100040000' });
  assert.deepEqual([gearbox.stored_dtcs, gearbox.modules.map(m => m.stored_dtcs)], [[], [[], []]]);
  // A module that turns the light on, or whose status may not be filled in, stays unknown.
  for (const gearbox of [{ ...silent(), '0101': '410180076504' }, { ...silent(), '0101': '410100000000' }]) {
    const { codes: { data } } = await read(says({ can: false }), gearbox);
    assert.deepEqual([data.stored_dtcs, data.modules.map(m => m.stored_dtcs), data.stored_dtcs_note], [null, [[], null], undefined]);
  }
  // A gearbox whose engine was not heard does not speak for the car, also when the modules have names.
  const speed = { '010D': '410D00' };
  const alone = await session(t, carWith({ 10: speed, 18: { ...silent(), ...speed, '0101': '410100040000' } }));
  await alone('read_live_data', { pids: ['vehicle_speed'] });
  const { stored_dtcs, modules } = await alone('read_dtcs');
  assert.deepEqual([stored_dtcs, modules.map(m => [m.address, m.dtc_count, m.stored_dtcs])], [null, [['10', null, null], ['18', 0, null]]]);
  // A count of another module, or one that is not 0, does not help.
  const pending = { '07': '47000000000000' };
  const unknown = await read({ ...silent(), ...pending }, { ...silent(), ...pending, '0101': undefined });
  assert.deepEqual([unknown.codes.data.stored_dtcs, unknown.codes.data.modules.map(m => m.stored_dtcs)], [null, [[], null]]);
  const counted = await read(silent(), { ...silent(), '0101': '410101076504' });
  assert.deepEqual([counted.codes.data.stored_dtcs, counted.codes.data.stored_dtcs_incomplete, counted.codes.data.modules.map(m => m.stored_dtcs)], [null, [], [[], null]]);
  assert.match(counted.codes.data.stored_dtcs_note, /^10 sent no list of stored codes.*\. 18 counts 1 stored code \(0101\), but sent none \(03\), twice the same\./);
  assert.match(counted.text, /- Stored codes: \*\*not complete\*\* \(a control module counts more codes than it sent\)\n/);
  // A list that arrives damaged is not silence, whatever the module counts.
  const damaged = await read(silent(), { ...silent(), '03': { raw: ['486B18430730071507'] } });
  assert.match(damaged.codes.data.error, /18 stored_dtcs: Incomplete answer from 18/);
  assert.deepEqual(damaged.codes.data.modules.map(m => m.stored_dtcs), [[], null]);
});

test('sensors that only another module offers are listed by its name, not as missing', async t => {
  const engine = { ...says({}), '0100': '4100983B8011', '0120': '412000000001', '0140': '414040000000', '010C': ENGINE['010C'] };
  const hybrid = { ...says({}), '0100': '410080000001', '0120': '412000000001', '0140': '414000000021', '0160': '416000000001', '0180': '418000000001', '01A0': '41A004000000', '015B': '415BB3', '01A6': '41A6000CD97C', '010C': undefined };
  const car = carWith({ '7E8': engine, '7EA': hybrid });
  const call = await session(t, car);
  const supported = await call('read_supported_pids');
  assert.deepEqual([supported.isError, supported.complete, supported.module], [false, true, '7E8']);
  assert.deepEqual(supported.other_module_sensor_names, { hybrid_battery_remaining: '7EA', odometer: '7EA' });
  for (const name of ['hybrid_battery_remaining', 'odometer']) assert.ok(![...supported.supported_sensor_names, ...supported.not_advertised_sensor_names, ...supported.unknown_sensor_names].includes(name), name);
  assert.match(supported.other_module_note, /read_live_data reads them, too/);
  // The engine module ends at 0140; the later lists are asked for because the other module has them.
  assert.deepEqual(requests(car), ['0100', '0100', '0120', '0140', '0160', '0180', '01A0']);
  assert.deepEqual(supported.blocks.map(b => b.supported_pids?.length), [11, 1, 1, 0, 0, 0]);
  assert.deepEqual((await call('read_live_data', { pids: Object.keys(supported.other_module_sensor_names) })).live_data, {
    hybrid_battery_remaining: { value: 70.2, unit: '%', module: '7EA' }, odometer: { value: 84210.8, unit: 'km', module: '7EA' },
  });
  // What both have is the engine's, and a list of the other module that cannot be read leaves its sensors unknown.
  const [shared, damaged] = [await session(t, carWith({ '7E8': { ...engine, '0140': '414000000020' }, '7EA': hybrid })), await session(t, carWith({ '7E8': engine, '7EA': { ...hybrid, '01A0': '41A004' } }))];
  assert.deepEqual((await shared('read_supported_pids')).other_module_sensor_names, { odometer: '7EA' });
  const partly = await damaged('read_supported_pids');
  assert.match(partly.blocks.at(-1).error, /Invalid support bitmap for 01A0/);
  assert.deepEqual([partly.complete, partly.other_module_sensor_names, partly.unknown_sensor_names.includes('odometer')], [true, { hybrid_battery_remaining: '7EA' }, true]);
});

// A control module that needs longer first says "request received, answer follows": 7F, the mode, 78.

const wait = command => `7F${command.slice(0, 2)}78`;
/** All answers of a module with that line in front of them, `times` times. */
const slow = (answers, times = 1) => Object.fromEntries(Object.entries(answers).map(([command, answer]) => [command, [...Array(times).fill(wait(command)), answer].flat()]));

for (const [label, engine, gearbox, can] of [
  ['CAN with 11-bit addresses', '7E8', '7E9', true], ['CAN with 29-bit addresses', '18DAF110', '18DAF118', true], ['an older protocol', '10', '18', false],
]) {
  test(`${label}: a module that first asks for more time is read, whether it is the only one or not`, async t => {
    const codes = { stored: ['P0420', 'P0171'], pending: ['P0455'], ...(can ? { permanent: ['P0420'] } : {}), can };
    for (const times of [1, 2]) {
      const car = carWith({ [engine]: slow({ ...says(codes), ...ENGINE, '020200': '4202000420' }, times) });
      const call = await session(t, car);
      const { isError, stored_dtcs, pending_dtcs, modules } = await call('read_dtcs');
      assert.deepEqual([isError, stored_dtcs, pending_dtcs, modules], [false, ['P0420', 'P0171'], ['P0455'], undefined]);
      // The first answer behind 78 is read once more with headers: only names show that it comes from the same module. After
      // that they stay on, so one request is enough. On the older protocols a list with codes is then always read twice.
      assert.deepEqual(requests(car), can ? ['0101', '0101', '03', '07'] : ['0101', '0101', '03', '03', '07', '07']);
      assert.deepEqual((await call('read_permanent_dtcs')).permanent_dtcs, can ? ['P0420'] : null);
      car.sent.length = 0;
      assert.deepEqual((await call('read_live_data', { pids: ['rpm', 'coolant_temp'] })).live_data, { rpm: { value: 750, unit: 'rpm' }, coolant_temp: { value: 83, unit: 'degC' } });
      assert.equal((await call('read_freeze_frame')).freeze_frame.dtc, 'P0420');
      assert.deepEqual(requests(car).slice(0, 3), ['010C', '0105', '020200']);
    }
    // How often it asks for more time can change from one read to the next.
    const stored = read => [...Array(1 + (read % 2)).fill(wait('03')), says(codes)['03']].flat();
    const two = carWith({ [engine]: { ...slow(says(codes)), '03': stored }, [gearbox]: says({ stored: ['P0730'], ...(can ? { permanent: [] } : {}), can }) });
    const call = await session(t, two);
    const all = await call('read_dtcs');
    assert.deepEqual([all.isError, all.stored_dtcs, all.modules.map(m => [m.address, m.stored_dtcs, m.pending_dtcs])],
      [false, ['P0420', 'P0171', 'P0730'], [[engine, ['P0420', 'P0171'], ['P0455']], [gearbox, ['P0730'], []]]]);
    if (can) assert.deepEqual(requests(two), ['0101', '0101', '03', '03', '07', '07']); // see 'a loss of exactly the line with 78'
  });
}

test('more time for a long answer: the VIN, also with the echo on, and with the 78 of another module between its frames', async t => {
  for (const [first, second] of [['7E8', '7E9'], ['18DAF110', '18DAF118']]) {
    const alone = carWith({ [first]: slow(ENGINE, 2) });
    const send = alone.sendRaw;
    alone.sendRaw = async command => `${command.startsWith('AT') ? '' : `${command}\r`}${await send(command)}`; // the chip has restarted
    assert.equal((await (await session(t, alone))('read_vin')).vin, '1HGFC2F56GA000042');
    const between = carWith({ [first]: ENGINE, [second]: { '0902': wait('0902') } });
    const { vin, module } = await (await session(t, between))('read_vin');
    assert.deepEqual([vin, module], ['1HGFC2F56GA000042', first]);
    // The answer of the other module is missing. A part of it could stand in this one, so the same VIN has to come twice with headers.
    assert.deepEqual(requests(between), ['0100', '0902', '0902', '0902']);
  }
});

test('more time for module information and monitor tests; without an answer they are not called "not supported"', async t => {
  const info = { '0900': '490050000000', '0904': `490401${Buffer.from('37805-5AA-A110').toString('hex')}0000`.toUpperCase(), '0600': '4600C0000000', '0601': '46018010000500010009', '0602': '46028010000500010009' };
  const read = async answers => {
    const call = await session(t, carWith({ '7E8': answers }));
    return [(await call('read_ecu_info')).modules[0], (await call('read_monitor_tests')).modules[0]];
  };
  const [known, tests] = await read(slow(info));
  assert.deepEqual([known.calibration_ids, known.errors, tests.tests.length, tests.errors], [['37805-5AA-A110'], undefined, 2, undefined]);
  const [late, partly] = await read({ ...info, '0904': wait('0904'), '0601': wait('0601') });
  assert.deepEqual(late, { address: '7E8', not_supported: ['name', 'calibration_verification_numbers'], errors: { calibration_ids: '7E8 asked for more time (7F0978), but its answer did not come in time' } });
  assert.deepEqual([partly.tests.length, partly.errors], [1, { '01': '7E8 asked for more time (7F0678), but its answer did not come in time' }]);
  const [unread] = await read({ ...info, '0900': wait('0900') });
  assert.deepEqual(unread, { address: '7E8', errors: { supported_information: '7E8 asked for more time (7F0978), but its answer did not come in time' } });
});

test('7F xx 78 with headers is found on all older protocols, and a line of codes is never taken for it', () => {
  for (const header of ['486B10', '416B10', '83F110']) for (const command of ['0101', '03', '020200', '0902']) assert.equal(isPending(`${header}7F${command.slice(0, 2)}78B4`, command), true, `${header} ${command}`);
  for (const [line, command] of [['4301017F037800', '03'], ['4701017F077800', '07'], ['416B1041018107', '0101']]) assert.equal(isPending(line, command), false, line);
});

test('a module that only asks for more time: an error that says so, never "no codes" or "not supported"', async t => {
  const silent = Object.fromEntries(['0101', '03', '07', '0A', '020200', '010C', '0902'].map(command => [command, wait(command)]));
  const hint = /still working on its answer.*says nothing about the codes.*wait a few seconds and read again/;
  const car = carWith({ '7E8': { ...silent, '0101': says({})['0101'] } });
  const call = await session(t, car);
  for (const [tool, command] of [['read_dtcs', '03'], ['read_permanent_dtcs', '0A'], ['read_freeze_frame', '020200'], ['read_vin', '0902']]) {
    const result = await call(tool);
    assert.deepEqual([result.isError, result.error], [true, `Unexpected response to "${command}": the car asked for more time (${wait(command)}), but its answer did not come in time`]);
    assert.match(result.hint, hint);
  }
  // Watching goes on: only this value is missing.
  const watched = await call('watch_live_data', { pids: ['rpm'], seconds: 5, interval_seconds: 5 });
  assert.deepEqual([watched.summary.rpm.failed, watched.stopped_early], [2, undefined]);
  assert.match(watched.hint, hint);
  assert.deepEqual(requests(car), ['0101', '03', '0A', '020200', '0902', '010C', '010C'], 'no request is repeated');
  // An adapter that ends every answer after its first line shows the same.
  const cut = carWith({ '7E8': slow(says({ permanent: ['P0420'] })) });
  const send = cut.sendRaw;
  cut.sendRaw = async command => (command.startsWith('AT') ? send(command) : (await send(command)).split('\r')[0]);
  assert.match((await (await session(t, cut))('read_permanent_dtcs')).error, /asked for more time/);
  // With two modules, the other one stays readable.
  const two = await session(t, carWith({ '7E8': { ...says({ stored: ['P0420'] }), '03': wait('03') }, '7E9': says({ stored: ['P0730'] }) }));
  const { error, modules } = await two('read_dtcs');
  assert.match(error, /^Not every control module could be read \(7E8 stored_dtcs: 7E8 asked for more time \(7F0378\), but its answer did not come in time\)$/);
  assert.deepEqual(modules.map(m => m.stored_dtcs), [null, ['P0730']]);
});

test('a module that is still busy on the second read is not overlooked: its codes, or an error', async t => {
  for (const [first, second, can] of [['7E8', '7E9', true], ['10', '18', false]]) for (const [tool, command] of [['read_dtcs', '0101'], ...(can ? [['read_permanent_dtcs', '0A']] : [])]) {
    const engine = says({ stored: ['P0420'], permanent: ['P0420'], can });
    const car = later => carWith({ [first]: { ...engine, [command]: read => (read === 1 ? wait(command) : later) }, [second]: says({ permanent: [], can }) });
    const busy = await (await session(t, car(null)))(tool);
    assert.match(busy.error, new RegExp(`^Ambiguous response to "${command}": a second read with headers did not match \\(.*${wait(command)}`));
    const ready = await (await session(t, car(engine[command])))(tool);
    assert.deepEqual([ready.isError, ready.stored_dtcs ?? ready.permanent_dtcs], [false, ['P0420']]);
  }
  // It can have missed 0101 as well, and then the car seems to have one module: the list of that one is not the car's.
  for (const [first, second, can] of [['7E8', '7E9', true], ['10', '18', false]]) {
    const car = carWith({ [first]: { '03': read => (read === 1 ? wait('03') : null) }, [second]: says({ can }) });
    assert.match((await (await session(t, car))('read_dtcs')).error, /^Ambiguous response to "03": a second read with headers did not match/);
  }
  // Two were busy on the first read. One of them is so again, and answers; the other one is silent.
  const three = carWith({ '7E8': { '0A': read => (read === 1 ? wait('0A') : null) }, '7E9': { '0A': '4A00' }, '7EA': { '0A': read => (read === 1 ? wait('0A') : [wait('0A'), '4A00']) } });
  assert.match((await (await session(t, three))('read_permanent_dtcs')).error, /^Ambiguous response to "0A": a second read with headers did not match/);
  // The value of the engine is enough, whoever else asked for more time.
  const car = carWith({ '7E8': ENGINE, '7E9': { '0105': read => (read === 1 ? wait('0105') : null) } });
  assert.deepEqual((await (await session(t, car))('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp, { value: 83, unit: 'degC' });
});

test('older cars: a module that has asked for more time is neither silent nor refusing, so it never ends as "no codes"', async t => {
  const quiet = says({ can: false });
  const read = async modules => (await session(t, carWith(modules)))('read_dtcs');
  const late = { 'only 78': wait, '78 once, then nothing': command => read => (read === 1 ? wait(command) : null) };
  const others = { nobody: undefined, 'a list': quiet, 'silent about codes': { ...quiet, '03': undefined }, 'silent on 0101': { ...quiet, '0101': undefined }, 'refuses 0101': { ...quiet, '0101': '7F0111' } };
  for (const [first, second] of [['10', '18'], ['18', '10'], ['7A', '6E']]) for (const [kind, line] of Object.entries(late)) for (const [beside, other] of Object.entries(others)) {
    for (const module of [{ ...quiet, '03': line('03') }, { ...quiet, '03': undefined, '0101': line('0101') }]) {
      const { isError, error, stored_dtcs, modules } = await read({ [first]: module, ...(other ? { [second]: other } : {}) });
      const label = `${first} ${module['0101'] === quiet['0101'] ? '03' : '0101'}: ${kind}, beside it: ${beside}`;
      assert.deepEqual([isError, stored_dtcs?.length === 0, modules?.find(m => m.address === first)?.stored_dtcs?.length === 0], [true, false, false], label);
      assert.match(error, /asked for more time|a second read with headers did not match/, label);
    }
  }
  // Without the 78, the same module has none by its own count, and 78 before a refusal is a refusal.
  assert.deepEqual((await read({ 10: { ...quiet, '03': undefined } })).stored_dtcs, []);
  const refused = await read({ 10: { ...quiet, '03': [wait('03'), '7F0311'] } });
  assert.deepEqual([refused.isError, refused.stored_dtcs, refused.stored_dtcs_note], [false, null, undefined]);
});

test('older cars: more time for 0101 does not confuse which module is the engine', async t => {
  const engine = { ...says({ stored: ['P0420'], can: false }), ...ENGINE }, gearbox = { ...says({ monitors: '040000', can: false }), ...GEARBOX };
  const coolant = async call => (await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp;
  for (const [first, second] of [[slow(engine), gearbox], [engine, slow(gearbox)], [slow(engine, 2), slow(gearbox)]]) for (const before of ['read_dtcs', 'read_readiness', undefined]) {
    const call = await session(t, carWith({ '7A': first, '6E': second }));
    if (before) await call(before);
    assert.deepEqual(await coolant(call), { value: 83, unit: 'degC', module: '7A' });
    const { module, readiness_monitors, engine_module } = await call('read_readiness');
    assert.deepEqual([module, readiness_monitors.misfire, engine_module.address], ['7A', 'complete', '7A']);
  }
  // One that has only asked for more time can be the engine or not. As soon as it has answered, the engine is known.
  for (const late of ['7A', '6E']) {
    const modules = { '7A': engine, '6E': gearbox };
    const status = modules[late]['0101'];
    modules[late] = { ...modules[late], '0101': read => (read <= 4 ? wait('0101') : status) }; // it is read twice each time
    const call = await session(t, carWith(modules));
    assert.match((await coolant(call)).error, /^Ambiguous response to "0105": 2 control modules answered \(6E, 7A\)/);
    assert.match((await call('read_readiness')).error, /^Ambiguous response to "0101": 2 control modules answered/);
    assert.equal((await call('read_readiness')).engine_module.address, '7A');
    assert.deepEqual(await coolant(call), { value: 83, unit: 'degC', module: '7A' });
  }
});

test('a new connection, or a pause: a slow module of the next car is not overlooked, nor taken for the engine of the last one', async t => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const coolant = async call => (await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp;
  const engine = { ...says({ can: false }), ...ENGINE }, gearbox = { ...says({ monitors: '040000', can: false }), ...GEARBOX };
  for (const [way, toAnotherCar] of [['reconnect', call => call('reconnect')], ['a pause', () => { clock += 10001; }]]) {
    const car = carWith({ '7E8': slow({ ...says({}), ...ENGINE }) });
    const call = await session(t, car);
    await call('read_dtcs');
    clock += 10000;
    car.sent.length = 0;
    assert.equal((await coolant(call)).value, 83, way);
    Object.assign(car.modules, { '7E8': { '0105': wait('0105') }, '7E9': GEARBOX });
    await toAnotherCar(call);
    car.sent.length = 0;
    assert.match((await coolant(call)).error, /7E8 asked for more time/, way);
    assert.deepEqual(requests(car), way === 'reconnect' ? ['0100', '0105', '0105'] : ['0105'], way); // headers are off or still on
    // The engine that was known by its monitors: in the next car, the other module is it, and has not said so yet.
    const older = carWith({ '7A': slow(engine), '6E': slow(gearbox) });
    const ask = await session(t, older);
    assert.equal((await coolant(ask)).module, '7A', way);
    Object.assign(older.modules, { '7A': gearbox, '6E': { ...engine, '0101': read => (read <= 2 ? wait('0101') : engine['0101']) } });
    older.reads = {};
    await toAnotherCar(ask);
    assert.match((await coolant(ask)).error, /^Ambiguous response to "0105"/, way);
    await ask('read_readiness');
    await ask('read_readiness');
    assert.deepEqual(await coolant(ask), { value: 83, unit: 'degC', module: '6E' }, way);
  }
});

test('clearing codes: 44 behind a 78 of the same module confirms it, 78 alone does not, and 04 is sent once', async t => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  try {
    const codes = says({ stored: ['P0420'] });
    for (const [label, engine, gearbox, cleared] of [
      ['one module', ['7F0478', '44'], undefined, true],
      ['one module, 78 twice', ['7F0478', '7F0478', '44'], undefined, true],
      ['one module, nothing after 78', ['7F0478'], undefined, false],
      ['one module, 78 after 44', ['44', '7F0478'], undefined, false],
      ['one module, a refusal after 78', ['7F0478', '7F0422'], undefined, false],
      ['two modules', ['7F0478', '44'], ['44'], true],
      ['two modules, both 78', ['7F0478', '44'], ['7F0478', '44'], true],
      ['two modules, the engine only 78', ['7F0478'], ['44'], false],
      ['two modules, the gearbox only 78', ['44'], ['7F0478'], false],
    ]) for (const slowBefore of [false, true]) {
      const before = slowBefore ? slow(codes) : codes;
      const car = carWith({ '7E8': { ...before, '04': engine }, ...(gearbox ? { '7E9': { ...before, '04': gearbox } } : {}) });
      const result = await (await session(t, car, true))('clear_dtcs', { confirm: true });
      assert.deepEqual([result.isError, result.cleared, result.modules], [!cleared, cleared || undefined, cleared && gearbox ? ['7E8', '7E9'] : undefined], `${label}: ${result.error}`);
      if (!cleared) assert.match(result.hint, /^It is not certain whether the codes were cleared\. Read the codes again/, label);
      assert.equal(requests(car).filter(command => command === '04').length, 1, label);
    }
    // The engine asked for more time for 0101 and is still busy: nobody knows its name, so one 44 is not enough.
    const car = carWith({ '7E8': { '0101': read => (read === 1 ? wait('0101') : null) }, '7E9': { ...codes, '04': '44' } });
    const result = await (await session(t, car, true))('clear_dtcs', { confirm: true });
    assert.match(result.error, /^Unexpected response to "04": the answer to "0101" before it was not clear/);
    assert.match(result.hint, /^It is not certain whether the codes were cleared/);
    assert.deepEqual(requests(car), ['0101', '0101', '04']);
    // A module that refuses 0101 is there as well, so 44 behind a 78 can come from either of the two.
    for (const refusal of ['7F0111', [wait('0101'), '7F0111']]) for (const [engine, gearbox] of [['7F0478', '44'], [['7F0478', '44'], '7F0478']]) {
      const both = carWith({ '7E8': { ...codes, '04': engine }, '7E9': { '0101': refusal, '04': gearbox } });
      const { isError, hint } = await (await session(t, both, true))('clear_dtcs', { confirm: true });
      assert.equal(isError, true);
      assert.match(hint, /^It is not certain whether the codes were cleared/);
      assert.equal(requests(both).filter(command => command === '04').length, 1);
    }
    // 78 behind the late answer to an earlier 0101: that module is still busy, and has not confirmed either.
    const behind = await session(t, carWith({ '7E8': { ...codes, ...ENGINE, '04': '44' }, '7E9': { ...GEARBOX, '0101': [codes['0101'], wait('0101')] } }), true);
    await behind('read_live_data', { pids: ['coolant_temp'] });
    assert.match((await behind('read_dtcs')).error, /7E9 mil_on: 7E9 asked for more time \(7F0178\)/);
    assert.equal((await behind('clear_dtcs', { confirm: true })).error, 'Not every control module confirmed "04": no answer from 7E9; confirmed by 7E8');
    // With a name, it is missing by name.
    const named = await (await session(t, carWith({ '7E8': { '0101': wait('0101') }, '7E9': { ...codes, '04': '44' } }), true))('clear_dtcs', { confirm: true });
    assert.equal(named.error, 'Not every control module confirmed "04": no answer from 7E8; confirmed by 7E9');
  } finally {
    if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR;
    else process.env.OBD2MCP_ENABLE_CLEAR = old;
  }
});

test('more time, then "not supported" is a refusal, and a line of codes that looks like 78 stays what it is', async t => {
  const refusing = await session(t, carWith({ '7E8': { ...says({}), '0A': [wait('0A'), '7F0A11'] } }));
  assert.match((await refusing('read_permanent_dtcs')).note, /reported Mode 0A \(permanent codes\) as unsupported/);
  // A 78 that has lost a character, "busy" (21) and "conditions not correct" (22) do not mean that.
  for (const line of ['7F0A7', '7F0A21', '7F0A22']) {
    const { isError, error, note } = await (await session(t, carWith({ '7E8': { ...says({}), '0A': { raw: [line] } } })))('read_permanent_dtcs');
    assert.deepEqual([isError, error, note], [true, `Unexpected response to "0A": ${line}`, undefined]);
  }
  // 43 04 20 7F 03 78 00: the three codes P0420, C3F03 and C3800.
  const codes = await session(t, carWith({ 10: { '0101': '410183076504', '03': '4304207F037800', '07': '47000000000000' } }));
  assert.deepEqual((await codes('read_dtcs')).stored_dtcs, ['P0420', 'C3F03', 'C3800']);
  // On CAN, the first of two lines: 0:43 03 7F 03 78 00.
  const newer = carWith({ '7E8': says({ stored: ['C3F03', 'C3800', 'P0420'] }) });
  assert.deepEqual((await (await session(t, newer))('read_dtcs')).stored_dtcs, ['C3F03', 'C3800', 'P0420']);
  assert.deepEqual(requests(newer), ['0101', '03', '07']);
});

test('only the gearbox has answered 0101, and the engine asks for more time: nothing the gearbox says counts for the car', async t => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR; else process.env.OBD2MCP_ENABLE_CLEAR = old; });
  const engine = Object.fromEntries(['03', '0105', '04'].map(command => [command, wait(command)]));
  for (const adapter of ['shows headers', 'ignores ATH1', 'rejects ATH1']) {
    const error = adapter === 'shows headers' ? /7E8 asked for more time/ : /^Ambiguous or invalid response/;
    for (const first of ['read_dtcs', 'read_live_data', 'clear_dtcs']) {
      const car = carWith({ '7E8': engine, '7E9': { ...says({ monitors: '040000' }), ...GEARBOX, '04': '44' } }, { ignoresHeaders: adapter === 'ignores ATH1' });
      const send = car.sendRaw;
      if (adapter === 'rejects ATH1') car.sendRaw = async command => (command === 'ATH1' ? '?\r' : send(command));
      const call = await session(t, car, true);
      await call('read_readiness');
      for (const tool of [first, 'read_dtcs', 'read_live_data', 'clear_dtcs']) {
        const result = await call(tool, tool === 'clear_dtcs' ? { confirm: true } : tool === 'read_live_data' ? { pids: ['coolant_temp'] } : {});
        assert.match(result.live_data?.coolant_temp.error ?? result.error, error, `${adapter}: ${tool}, first ${first}`);
      }
    }
    // One module that confirms is enough without headers, too, as long as nothing else is said.
    const one = carWith({ '7E8': { ...says({}), '04': '44' } }, { ignoresHeaders: adapter === 'ignores ATH1' });
    const send = one.sendRaw;
    if (adapter === 'rejects ATH1') one.sendRaw = async command => (command === 'ATH1' ? '?\r' : send(command));
    assert.equal((await (await session(t, one, true))('clear_dtcs', { confirm: true })).cleared, true, adapter);
    assert.deepEqual(requests(one), ['0101', '04']);
  }
});

test('one module that asks for more time: headers stay on, but the results look as always until another one answers', async t => {
  for (const [address, gearbox, can] of [['7E8', '7E9', true], ['10', '18', false], ['7A', '6E', false]]) {
    const engine = { ...says({ stored: ['P0420'], can }), ...ENGINE };
    const car = carWith({ [address]: slow(engine) });
    const call = await session(t, car);
    const codes = await call('read_dtcs');
    assert.deepEqual([codes.stored_dtcs, codes.modules, codes.note], [['P0420'], undefined, undefined]);
    assert.deepEqual((await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp, { value: 83, unit: 'degC' });
    const { module, modules, engine_module } = await call('read_readiness');
    assert.deepEqual([module, modules, engine_module], [undefined, undefined, undefined]);
    assert.equal(car.sent.filter(command => command === 'ATH0').length, 1, 'only at the start');
    // Now the gearbox answers as well.
    car.modules[gearbox] = { ...says({ stored: ['P0730'], monitors: '040000', can }), ...GEARBOX };
    assert.deepEqual((await call('read_dtcs')).modules.map(m => [m.address, m.stored_dtcs]).sort(), [[address, ['P0420']], [gearbox, ['P0730']]].sort());
    assert.deepEqual((await call('read_live_data', { pids: ['coolant_temp'] })).live_data.coolant_temp, { value: 83, unit: 'degC', module: address });
  }
});

test('older cars: a module that refuses 03 is not silent, so its list stays unknown', async t => {
  const quiet = says({ can: false }), refuses = { ...quiet, '03': '7F0311' }, silent = { ...quiet, '03': undefined };
  const read = async modules => {
    const { isError, stored_dtcs, stored_dtcs_note, modules: said } = await (await session(t, carWith(modules)))('read_dtcs');
    return [isError, stored_dtcs, said.map(m => m.stored_dtcs), stored_dtcs_note?.replace(/ .*/, '')];
  };
  for (const refusal of ['7F0311', '7F0312', [wait('03'), '7F0311']]) for (const [first, second] of [['10', '18'], ['6E', '7A']]) {
    assert.deepEqual(await read({ [first]: quiet, [second]: { ...quiet, '03': refusal } }), [false, null, [[], null], undefined]);
    assert.deepEqual(await read({ [first]: { ...quiet, '03': refusal }, [second]: quiet }), [false, null, [null, []], undefined]);
  }
  // The codes of the other one are still those of the car, and who is really silent has none by its own count.
  assert.deepEqual(await read({ 10: says({ stored: ['P0420'], can: false }), 18: refuses }), [false, ['P0420'], [['P0420'], null], undefined]);
  assert.deepEqual(await read({ 10: quiet, 18: refuses, 28: silent }), [false, null, [[], null, []], '28']);
  // Whoever has refused it once does not have none because it says nothing later. In another car, that is forgotten.
  const car = carWith({ 10: quiet, 18: { ...quiet, '03': read => (read <= 2 ? '7F0311' : null) } });
  const call = await session(t, car);
  for (const lists of [[[], null], [[], null]]) assert.deepEqual((await call('read_dtcs')).modules.map(m => m.stored_dtcs), lists);
  await call('reconnect');
  assert.deepEqual((await call('read_dtcs')).modules.map(m => m.stored_dtcs), [[], []]);
});

test('clearing codes: whoever was heard has to confirm, also if its answer to 0101 cannot be used or it is silent then', async t => {
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR; else process.env.OBD2MCP_ENABLE_CLEAR = old; });
  const codes = says({ stored: ['P0420'] }), status = codes['0101'];
  const clear = async (modules, before) => {
    const car = carWith(modules);
    const call = await session(t, car, true);
    if (before) await call('read_live_data', { pids: ['coolant_temp'] }); // now the modules have names
    const { cleared, modules: by, error, hint } = await call('clear_dtcs', { confirm: true });
    assert.equal(requests(car).filter(command => command === '04').length, 1);
    if (!cleared) assert.match(hint, /^It is not certain whether the codes were cleared/);
    return cleared ? by ?? true : error;
  };
  const engine = { ...codes, ...ENGINE, '04': '44' };
  const damaged = { raw: ['7E906410100040000AA', '7E9064101000400'] }; // two frames, and the second one is cut
  for (const [label, answer] of [['two different answers', [status, '410100040000']], ['damaged', damaged], ['silent', undefined]]) {
    const gearbox = { ...GEARBOX, '0100': '410088080000', '0101': answer }; // its list has 0101
    assert.equal(await clear({ '7E8': engine, '7E9': gearbox }, true), 'Not every control module confirmed "04": no answer from 7E9; confirmed by 7E8', label);
    assert.deepEqual(await clear({ '7E8': engine, '7E9': { ...gearbox, '04': '44' } }, true), ['7E8', '7E9'], label);
  }
  // One whose list has no 0101 keeps no codes, and need not know the request. If it reports a status all the same, it does count.
  assert.equal(await clear({ '7E8': engine, '7E9': GEARBOX }, true), true);
  assert.deepEqual(await clear({ '7E8': engine, '7E9': { ...GEARBOX, '0101': status, '04': '44' }, '7EA': GEARBOX }, true), ['7E8', '7E9']);
  assert.match(await clear({ '7E8': engine, '7E9': { ...GEARBOX, '0101': status } }, true), /no answer from 7E9; confirmed by 7E8$/);
  // Its list is asked for if nobody has done that yet, as when the session began with the codes.
  const usual = carWith({ '7E8': engine, '7E9': GEARBOX });
  const talk = await session(t, usual, true);
  await talk('read_dtcs');
  await talk('read_live_data', { pids: ['coolant_temp'] });
  assert.equal((await talk('clear_dtcs', { confirm: true })).cleared, true);
  assert.deepEqual(requests(usual).slice(-3), ['0101', '0100', '04']);
  // The only module that has a name so far, because it asks for more time, and then another one with an answer like that.
  const second = { '0101': [status, '410100040000'] };
  assert.equal(await clear({ '7E8': { ...slow({ ...codes, ...ENGINE }), '04': '44' }, '7E9': second }, true), 'Not every control module confirmed "04": no answer from 7E9; confirmed by 7E8');
  assert.equal(await clear({ '7E8': engine, '7E9': second }), 'Not every control module confirmed "04": no answer from 7E9; confirmed by 7E8', 'nothing was read before');
  assert.equal(await clear({ '7E8': { ...slow({ ...codes, ...ENGINE }), '04': '44' } }, true), true);
  // For reading codes, whoever said something unusable once does not matter any more when only one module answers.
  const once = await session(t, carWith({ '7E8': engine, '7E9': { '0101': read => (read <= 2 ? second['0101'] : null) } }));
  assert.match((await once('read_dtcs')).error, /^Ambiguous response to "0101"/);
  const { stored_dtcs, modules } = await once('read_dtcs');
  assert.deepEqual([stored_dtcs, modules], [['P0420'], undefined]);
  // The other one keeps no codes, so the engine is the only one that has to confirm. It does have to.
  const hybrid = { '0100': '410000080000', '0105': '410550', '04': '44' };
  assert.equal(await clear({ '7E8': { ...engine, '04': undefined }, '7EA': hybrid }, true), 'Not every control module confirmed "04": no answer from 7E8; confirmed by 7EA');
  // Without names, one 44 is not enough when 0101 has shown more than one module, or one that did not answer in time.
  assert.match(await clear({ '7E8': { ...engine, '0101': wait('0101') } }), /^Unexpected response to "04": the answer to "0101" before it was not clear/);
  for (const answer of ['01000400', read => (read === 1 ? status : null)]) {
    assert.match(await clear({ '7E8': engine, '7E9': { ...GEARBOX, '0101': answer } }), /^Unexpected response to "04": the answer to "0101" before it was not clear/);
  }
  // A 44 with something behind it is what is left of another line, here of 48 6B 10 7F 04 78 BE.
  assert.match(await clear({ 10: { ...says({ can: false }), '04': { raw: ['4478BE'] } } }), /^Unexpected response to "04": 4478BE/);
  // A line that lost four characters of its address does not add a module that would have to confirm from then on.
  const long = carWith({ '18DAF110': { ...engine, '010C': read => (read === 1 ? { raw: ['18DA04410C0BB8AAAAAA'] } : '410C0BB8') }, '18DAF118': { ...GEARBOX, '0101': status, '04': '44' } });
  const ask = await session(t, long, true);
  await ask('read_live_data', { pids: ['coolant_temp', 'rpm'] });
  assert.deepEqual((await ask('clear_dtcs', { confirm: true })).modules, ['18DAF110', '18DAF118']);
  // It is enough for the only module, also if that one sends its status twice.
  for (const answer of [status, [status, status], undefined]) assert.equal(await clear({ '7E8': { ...engine, '0101': answer } }), true);
  // Two modules that confirm by name are enough as well, and a refusal is told with its reason.
  const twice = { ...engine, '0101': [status, status] }, gearbox = { ...says({}), '04': '44' };
  assert.deepEqual(await clear({ '7E8': twice, '7E9': gearbox }), ['7E8', '7E9']);
  for (const answer of ['7F0121', '01000400']) assert.deepEqual(await clear({ '7E8': engine, '7E9': { ...gearbox, '0101': answer } }), ['7E8', '7E9'], `${answer} to 0101`);
  for (const answer of [gearbox['0101'], '7F0121']) assert.match(await clear({ '7E8': twice, '7E9': { ...gearbox, '0101': answer, '04': '7F0422' } }), /Unexpected answer from 7E9: 7F0422; confirmed by 7E8$/);
});

test('after a 78 without an answer the next request waits, so that the busy module hears it; never without 78, and not for long', async t => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const pids = ['rpm', 'coolant_temp', 'vehicle_speed'];
  // The engine needs a second for 010C and hears nothing until then. The gearbox has a coolant temperature as well.
  let busy = 0;
  const hears = answer => () => (clock < busy ? null : answer);
  const engine = { ...Object.fromEntries(Object.entries({ ...says({}), ...ENGINE }).map(([command, answer]) => [command, hears(answer)])), '010C': () => { busy = clock + 1000; return wait('010C'); } };
  const car = carWith({ '7E8': engine, '7E9': { ...says({ monitors: '040000' }), ...GEARBOX } });
  car.sleep = async ms => { car.waits.push(ms); clock += ms; };
  const { live_data } = await (await session(t, car))('read_live_data', { pids });
  assert.match(live_data.rpm.error, /asked for more time/);
  assert.deepEqual([live_data.coolant_temp, live_data.vehicle_speed], [{ value: 83, unit: 'degC', module: '7E8' }, { value: 0, unit: 'km/h', module: '7E8' }]);
  assert.deepEqual(car.waits, [1500], 'once, and not again when the answers come');
  // The same if a module is silent on the second read of an answer behind 78, which can then be that of another one.
  const silent = carWith({ '7E8': { '0105': read => (read === 1 ? wait('0105') : null) }, '7E9': GEARBOX });
  await (await session(t, silent))('read_live_data', { pids: ['coolant_temp', 'vehicle_speed'] });
  assert.deepEqual(silent.waits, [1500]);
  // Codes are cleared only after such a wait, too, and the request is still sent once.
  const old = process.env.OBD2MCP_ENABLE_CLEAR;
  process.env.OBD2MCP_ENABLE_CLEAR = '1';
  t.after(() => { if (old === undefined) delete process.env.OBD2MCP_ENABLE_CLEAR; else process.env.OBD2MCP_ENABLE_CLEAR = old; });
  const clearing = carWith({ '7E8': { '0101': wait('0101'), '04': '44' } });
  clearing.sleep = async ms => { clearing.sent.push(`wait ${ms}`); };
  await (await session(t, clearing, true))('clear_dtcs', { confirm: true });
  assert.deepEqual(clearing.sent.filter(command => !command.startsWith('AT')), ['0101', 'wait 1500', '04']);
  // Every answer is too late: all waits of a report together are limited, until the car has had a rest or is connected again.
  const late = carWith({ '7E8': Object.fromEntries(Object.keys({ ...says({}), ...ENGINE, '020200': '' }).map(command => [command, wait(command)])) });
  const call = await session(t, late);
  const waited = async () => { late.waits.length = 0; await call('read_diagnostic_report'); return late.waits.reduce((sum, ms) => sum + ms, 0); };
  assert.equal(await waited(), 6000);
  assert.equal(await waited(), 0);
  clock += 10001;
  assert.equal(await waited(), 6000);
  await call('reconnect');
  assert.equal(await waited(), 6000);
  // Whoever does not ask for more time, or answers right after it, never waits.
  for (const change of [answers => answers, slow]) {
    const modules = { '7E8': change({ ...says({ stored: ['P0420'], permanent: [] }), ...ENGINE }), '7E9': change({ ...says({ monitors: '040000', permanent: [] }), ...GEARBOX }) };
    for (const quick of [carWith({ '7E8': modules['7E8'] }), carWith(modules)]) {
      const ask = await session(t, quick);
      for (const tool of ['read_diagnostic_report', 'read_supported_pids', 'read_vin', 'read_ecu_info', 'read_monitor_tests']) await ask(tool);
      assert.deepEqual(quick.waits, []);
    }
  }
});

test('a loss of exactly the line with 78 does not change what the modules say', async t => {
  const module = (codes, line) => { const answers = says({ stored: codes, pending: codes, permanent: codes, '020200': `420200${codeBytes(codes.slice(0, 1))}` }); return line ? slow(answers) : answers; };
  const tools = { '0101': 'read_dtcs', '03': 'read_dtcs', '07': 'read_dtcs', '0A': 'read_permanent_dtcs', '020200': 'read_freeze_frame' };
  // Only the gearbox asks for more time, or both do. The loss begins in the line before the one with 78.
  for (const [first, commands, from, to] of [[false, Object.keys(tools), 0, 40], [true, ['020200'], 40, 60]]) for (const command of commands) {
    const read = async at => {
      const car = carWith({ '7E8': module(['P0301', 'P0302'], first), '7E9': module(['P0730'], true) }), call = await session(t, car), send = car.sendRaw;
      await call('read_dtcs');
      let lost = at < 0;
      car.sendRaw = async sent => {
        const text = await send(sent);
        if (sent !== command || lost) return text;
        lost = true;
        return text.slice(0, at) + text.slice(at + 20); // as long as a line with 11-bit addresses
      };
      const { isError, freeze_frame, ...result } = await call(tools[command]);
      return isError ? 'error' : freeze_frame ?? result; // the freeze frame of the engine is what counts
    };
    const whole = await read(-1);
    for (let at = from; at < to; at++) {
      const said = await read(at);
      if (said !== 'error') assert.deepEqual(said, whole, `${command}, lost at ${at}`);
    }
  }
});
