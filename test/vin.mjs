import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';
import { carNumber, decodeVin, readCarNumber, vinCheckDigit, withoutNumber } from '../dist/vin.js';

// All VINs here are fictional or published textbook examples, all chassis numbers are fictional.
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
  // Zeros in front fill up a shorter number, and a module without a VIN can have nothing but zeros. Their check digit even matches.
  for (const text of ['00000ABC121234567', '0'.repeat(17)]) assert.equal(decodeVin(text, NOW), null, text);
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

const VIN = '1HGFC2F56GA000042', CHASSIS = 'ABC12-1234567';
const ZEROS = '\0'.repeat(4);
const hex = text => Buffer.from(text, 'latin1').toString('hex').toUpperCase();

/**
 * An adapter on a car that has no trouble codes and answers 0902. `modules` maps the address of a control module to its
 * 17 characters, or to a function that gets the number of the read. Two digits stand for an older protocol. `damage` is
 * what happens to the text of that answer between the adapter and the computer.
 */
function carWith(modules, damage = text => text) {
  const car = {
    sent: [], headers: false, reads: 0,
    describe: () => 'serial:COM3@38400', open: async () => {}, close: async () => {},
    sendRaw: async command => {
      car.sent.push(command);
      if (/^ATH[01]$/.test(command)) car.headers = command === 'ATH1';
      if (command.startsWith('AT')) return command === 'ATZ' ? 'ELM327 v1.5\r' : 'OK\r';
      if (command === '0902') car.reads++;
      const rows = Object.entries(modules).map(([address, text]) => printed(address, command, typeof text === 'function' ? text(car.reads) : text, car.headers));
      // The lines of several modules reach the adapter mixed: A1 B1 B2 A2 A3 B3.
      const lines = Array.from({ length: 5 }, (_, i) => (i % 2 ? [...rows].reverse() : rows).flatMap(row => row[i] ?? [])).flat();
      const answer = `${lines.join('\r') || 'NO DATA'}\r\r`;
      return command === '0902' ? damage(answer, car.reads) : answer;
    },
  };
  return car;
}

function printed(address, command, text, headers) {
  const older = address.length === 2;
  if (command === '0101') return [headers ? (older ? `486B${address}41010007E50000` : `${address}0641010007E500AA`) : '41010007E500'];
  if (command !== '0902') return [];
  if (older) {
    return Array.from({ length: 5 }, (_, i) => `49020${i + 1}${hex(`\0\0\0${text}`.slice(i * 4, i * 4 + 4))}`)
      .map(line => (headers ? `486B${address}${line}00` : line)); // the checksum does not matter here
  }
  const message = `490201${hex(text)}`;
  const frames = [message.slice(0, 12), message.slice(12, 26), message.slice(26)];
  return headers ? frames.map((data, i) => `${address}${['1014', '21', '22'][i]}${data}`) : ['014', ...frames.map((data, i) => `${i}:${data}`)];
}

async function session(t, car) {
  const server = buildServer(new Elm327(car), false, { reportDir: null });
  const client = new Client({ name: 'vin-test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  t.after(async () => { await client.close(); await server.close(); });
  return client;
}
const read = async (client, name = 'read_vin') => JSON.parse((await client.callTool({ name, arguments: {} })).content[0].text);
const requests = car => car.sent.filter(command => !command.startsWith('AT'));

test('a car sold in Japan: its chassis number and type code, from an answer that comes twice', async t => {
  for (const address of ['7E8', '10']) {
    for (const [text, number, type] of [
      [`${ZEROS}${CHASSIS}`, CHASSIS, 'ABC12'], [`${CHASSIS}${ZEROS}`, CHASSIS, 'ABC12'], [`${CHASSIS}    `, CHASSIS, 'ABC12'],
      ['       AB1-234567', 'AB1-234567', 'AB1'], ['\0\0\0ABC123-4567890', 'ABC123-4567890', 'ABC123'],
    ]) {
      const car = carWith({ [address]: text });
      const { note, source, ...data } = await read(await session(t, car));
      assert.deepEqual(data, { vin: null, chassis_number: number, type_code: type }, 'and nothing is decoded');
      assert.match(note, /not a 17-character VIN\. Cars sold in Japan usually have such a number, so nothing is wrong with the reading\./);
      assert.match(note, /For recalls in Japan, the whole number belongs in the maker's lookup, not in the transport ministry's, .*identifies the car like a VIN: remove it before sharing/);
      assert.deepEqual(requests(car), ['0100', '0902', '0902'], address);
    }
    const car = carWith({ [address]: VIN });
    assert.equal((await read(await session(t, car))).vin, VIN);
    assert.deepEqual(requests(car), ['0100', '0902'], 'a VIN is read once, as before');
  }
});

test('with several control modules, the chassis number is that of the engine module', async t => {
  for (const [engine, gearbox] of [['7E8', '7E9'], ['10', '18']]) {
    for (const [other, note] of [[`${ZEROS}${CHASSIS}`, /remove it before sharing this result\.$/], ['\0'.repeat(17), new RegExp(`not a 17-character VIN.*The answer of ${gearbox} to the same request is different.*registration document`)]]) {
      const client = await session(t, carWith({ [engine]: `${ZEROS}${CHASSIS}`, [gearbox]: other }));
      await read(client, 'read_dtcs'); // on the older protocols, only this shows that the car has several modules
      const result = await read(client);
      assert.deepEqual([result.chassis_number, result.type_code, result.module], [CHASSIS, 'ABC12', engine], result.error);
      assert.match(result.note, note);
    }
  }
});

test('two answers that are not the same give no chassis number', async t => {
  for (const second of ['ABC12-1234568', VIN.slice(4), `ABC12-123456\0`]) {
    const result = await read(await session(t, carWith({ '7E8': n => (n === 1 ? `${ZEROS}${CHASSIS}` : `${ZEROS}${second}`) })));
    assert.equal(result.error, 'Ambiguous response to "0902": a second read did not match');
    assert.match(result.hint, /Read again/);
  }
});

test('what is not certainly a VIN or a chassis number is an error that shows only its form', async t => {
  const can = text => [1, ...Buffer.from(text, 'latin1')];
  for (const [bytes, form] of [
    [can('\0\0\0\0\0ABC121234567'), '[01][00]x5AAA999999999'], // without a hyphen it could be the rest of a VIN
    [can('\0\0\0ABC12\0-1234567'), '[01][00]x3AAA99[00]-9999999'],
    [can(`${ZEROS}abc12-1234567`), '[01][00]x4aaa99-9999999'],
    [can(`${ZEROS}ABC12-123456?`), '[01][00]x4AAA99-999999?'],
    [can(`${ZEROS}1BC12-1234567`), '[01][00]x49AA99-9999999'], // no type code begins with a digit
    [can(`\0\0\0ABC12-12345678`), '[01][00]x3AAA99-99999999'],
    [can(`\0\0${ZEROS}ABC12-12345`), '[01][00]x6AAA99-99999'],
    [can(`0000${CHASSIS}`), '[01]9999AAA99-9999999'],
    [can('00000ABC121234567'), '[01]99999AAA999999999'], [can('0'.repeat(17)), '[01]99999999999999999'],
    [can(`${CHASSIS}\xff\xff\xff\xff`), '[01]AAA99-9999999[FF]x4'],
    [can(CHASSIS), '[01]AAA99-9999999'], // not filled up
    [[...can(`${ZEROS}${CHASSIS}`).slice(1)], '[00]x4AAA99-9999999'], // no count
    [[2, ...can(`${ZEROS}${CHASSIS}`).slice(1)], '[02][00]x4AAA99-9999999'],
    [[0, 0, 0, ...can(`${ZEROS}${CHASSIS}`)], '[00]x3[01][00]x4AAA99-9999999'],
    [can('\0'.repeat(17)), '[01][00]x17'], [can(' '.repeat(17)), '[01][20]x17'],
  ]) {
    assert.throws(() => carNumber(bytes), { message: new RegExp(`^(?:Incomplete|Invalid or (?:incomplete|ambiguous)) VIN response\\. Its form, without the characters: ${form.replace(/[[\]\\?]/g, '\\$&')}$`) }, form);
  }
  const { error, hint } = await read(await session(t, carWith({ '7E8': '\0\0\0\0\0ABC121234567' })));
  assert.match(error, /AAA999999999$/);
  assert.match(hint, /registration document.*setup report/);
});

/** Whether a text gives away a part of the number, as characters or in hexadecimal digits. */
function givesAway(text, number, size = 3) {
  const digits = text.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  return Array.from({ length: number.length - size + 1 }, (_, i) => number.slice(i, i + size)).some(part => text.includes(part) || digits.includes(hex(part)));
}

test('a damaged answer gives the right number or an error, and the error does not contain the number', async () => {
  const outcome = async (car, several) => {
    const elm = new Elm327(car);
    if (several) await elm.answers('0101', '4101'); // from now on with headers
    return readCarNumber(elm).catch(err => ({ error: withoutNumber(err.message) }));
  };
  const other = 'JMZKF6W7A00000042';
  for (const [number, text] of [[VIN, VIN], [CHASSIS, `${ZEROS}${CHASSIS}`], [CHASSIS, `${CHASSIS}${ZEROS}`]]) {
    for (const modules of [{ '7E8': text }, { 10: text }, { '7E8': text, '7E9': other }, { 10: text, 18: other }]) {
      const several = Object.keys(modules).length > 1;
      let length, errors = 0;
      const whole = await outcome(carWith(modules, sent => { length = sent.length; return sent; }), several);
      assert.equal(whole.vin ?? whole.chassis_number, number, whole.error);
      const check = async (label, damage) => {
        // With one module, no damage passes, even if it is the same each time. With several, a second read has to show it.
        const result = await outcome(carWith(modules, (sent, n) => (several && n > 1 ? sent : damage(sent))), several);
        if (result.error === undefined) return assert.equal(result.vin ?? result.chassis_number, number, label);
        errors++;
        assert.ok(!givesAway(result.error, number) && !givesAway(result.error, other), `${label}: ${result.error}`);
      };
      // A gap at every place, of every size up to more than a line (with several modules, of the sizes that join two lines);
      // two lines swapped; a line twice; other text in between.
      const sizes = several ? [1, 2, 6, 7, 19, 20, 21, 22, 23] : Array.from({ length: 24 }, (_, i) => i + 1);
      for (let from = 0; from < length; from++) for (const size of sizes) await check(`${from}+${size}`, sent => sent.slice(0, from) + sent.slice(from + size));
      const onLines = change => sent => `${change(sent.split('\r').filter(Boolean)).filter(Boolean).join('\r')}\r\r`;
      for (let i = 0; i < 10; i++) {
        await check(`lines ${i} and ${i + 1} swapped`, onLines(l => [...l.slice(0, i), l[i + 1], l[i], ...l.slice(i + 2)]));
        await check(`line ${i} twice`, onLines(l => [...l.slice(0, i + 1), ...l.slice(i)]));
        await check(`text before line ${i}`, onLines(l => [...l.slice(0, i), '<RX ERROR', ...l.slice(i)]));
        await check(`line ${i} marked as damaged`, onLines(l => l.map((line, n) => (n === i ? `${line} <DATA ERROR` : line))));
      }
      assert.ok(errors > length, `${errors} of the damaged answers were errors`);
    }
  }
});

test('an error of read_vin does not contain the number either, but still says why and what to do', async t => {
  const without = i => text => text.split('\r').filter((_, n) => n !== i).join('\r');
  for (const [car, error, hint] of [
    [carWith({ 10: VIN }, without(2)), /^Ambiguous or invalid response to "0902" \(the answer is not shown, because it can contain the number of the car\)$/, /lost on the way.*Read again/],
    [carWith({ 10: VIN, 18: VIN }), /^Ambiguous or invalid response to "0902" \(the answer is not shown/, /More than one control module.*read_dtcs.*read the number again/],
    [carWith({ '7E8': `${ZEROS}${CHASSIS}` }, text => text.replace('\r1:', ' <DATA ERROR\r1:')), /^Adapter error for "0902" \(the answer is not shown/, /could not exchange clean data/],
    [carWith({ '7E8': VIN }, without(0)), /^Ambiguous multi-frame response to "0902"$/, /lost on the way.*Read again/],
    [carWith({ '7E8': VIN }, () => '7F0911\r\r'), /^The vehicle answered that it does not support "0902" \(7F0911\)$/, undefined],
  ]) {
    const result = await read(await session(t, car));
    assert.match(result.error, error);
    if (hint) assert.match(result.hint, hint);
    assert.ok(!givesAway(JSON.stringify(result), VIN) && !givesAway(JSON.stringify(result), CHASSIS), result.error);
  }
  // Numbers that are no part of an answer stay, and so do the errors of other requests.
  for (const text of ['Timeout waiting for adapter response to "0902" (8000 ms)', 'Ambiguous response to "0902": 2 control modules answered (7E8, 7E9)', 'Unexpected response to "0101": 43010420']) assert.equal(withoutNumber(text), text);
  // Who asked for more time (7F 09 78) and then sent nothing has not sent a number. An answer behind that line is left out like any other.
  for (const [what, who] of [['Unexpected', 'the car'], ['Invalid', '7E8'], ['Invalid', '18DAF110'], ['Invalid', 'A8']]) {
    const text = `${what} response to "0902": ${who} asked for more time (7F0978), but its answer did not come in time`;
    assert.equal(withoutNumber(text), text);
  }
  assert.ok(!givesAway(withoutNumber(`Ambiguous response to "0902": a second read with headers did not match (7F0978 | 490201${hex(VIN)}, then 7E8037F0978)`), VIN));
  // A module is not named by half of its address.
  for (const [what, address] of [['Invalid response to "0902": Incomplete frame', ' from 7E8'], ['Ambiguous response to "0902": a line does not name its control module', ' (E8101449020131)']]) {
    assert.equal(withoutNumber(what + address), `${what} (the answer is not shown, because it can contain the number of the car)`);
  }
});

test('on an older car with two modules that both send the number, the advice helps', async t => {
  const client = await session(t, carWith({ 10: VIN, 18: VIN }));
  assert.match((await read(client)).hint, /Read the trouble codes once \(read_dtcs\)/);
  await read(client, 'read_dtcs');
  const { vin, module } = await read(client);
  assert.deepEqual([vin, module], [VIN, '10']);
});

test('an answer that comes one request late does not put the number into another tool or a report, even without its first character', async t => {
  for (const [address, number, damage] of [['7E8', CHASSIS], ['10', CHASSIS], ['7E8', VIN, text => text.replace('4902', '902')]]) {
    const car = carWith({ [address]: number.padStart(17, '\0') }, damage), send = car.sendRaw, client = await session(t, car);
    await read(client, 'read_dtcs');
    // As after one prompt too many: from now on, every answer is that to the request before.
    let before = '\r\r';
    car.sendRaw = async command => { const answer = before; before = await send(command); return answer; };
    for (const name of ['connection_status', 'read_dtcs', 'read_live_data', 'read_diagnostic_report']) {
      await read(client);
      const result = JSON.stringify(await client.callTool({ name, arguments: {} }));
      assert.match(result, /the answer is not shown, because it can contain the number of the car/, name);
      assert.ok(!givesAway(result, number, 4), result);
    }
    const report = JSON.stringify(await client.callTool({ name: 'format_diagnostic_report', arguments: {} }));
    assert.ok(!givesAway(report, number, 4), report);
  }
});

test('a VIN of which the car itself has lost characters never becomes a chassis number', () => {
  for (const vin of [VIN, '1M8GDM9AXKP042788', 'JMZKF6W7A00000042', 'WVWZZZ1KZ6W000042']) {
    for (const filler of ['\0', ' ', '-', '\xff']) {
      for (let from = 0; from < 17; from++) for (let to = from + 1; to <= 17; to++) {
        const text = vin.slice(0, from) + filler.repeat(to - from) + vin.slice(to);
        assert.throws(() => carNumber([1, ...Buffer.from(text, 'latin1')]), /VIN response/, JSON.stringify(text));
      }
    }
  }
});

test('the chassis number is in no report, comparison or resource', async t => {
  const client = await session(t, carWith({ '7E8': `${ZEROS}${CHASSIS}` }));
  const seen = [];
  assert.equal((await read(client)).chassis_number, CHASSIS);
  for (const [name, args = {}] of [['read_diagnostic_report'], ['read_diagnostic_report'], ['compare_diagnostic_reports'], ['format_diagnostic_report'], ['format_diagnostic_report', { language: 'ja' }], ['connection_status']]) {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, name);
    seen.push(JSON.stringify(result));
  }
  for (const { uri } of (await client.listResources()).resources) seen.push(JSON.stringify(await client.readResource({ uri })));
  assert.ok(seen.length >= 14, `${seen.length} texts`);
  for (const text of seen) for (const part of ['ABC12', '1234567']) assert.ok(!text.includes(part) && !text.toUpperCase().includes(hex(part)), text.slice(0, 200));
});
