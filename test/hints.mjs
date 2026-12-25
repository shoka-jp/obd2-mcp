import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { buildServer } from '../dist/server.js';
import { atTerminal, clearingHint, errorHint } from '../dist/hints.js';

test('common adapter and vehicle errors get a plain-language next step', () => {
  for (const [message, pattern] of [
    ['Adapter error for "0101": UNABLE TO CONNECT', /ignition ON.*adapter and car may not work together.*many electric cars, some of the newest cars.*SAE J1979-2.*sold in Japan before about 2008\. Codes may still be stored: a workshop can read them/],
    ['Adapter error for "03": BUS INIT: ...ERROR', /ignition ON.*adapter and car may not work together.*Codes may still be stored: a workshop can read them/],
    ['Adapter error for "03": STOPPED', /was interrupted.*try again/],
    ...['CAN ERROR', 'BUS ERROR', 'BUS BUSY', 'FB ERROR', '41 0C 1A <DATA ERROR'].map(text => [`Adapter error for "010C": ${text}`, /ignition is ON and try again.*try another adapter/]),
    ['Ambiguous or invalid response to "0A": 4A 00 | 4A 01 04 20 <RX ERROR', /ignition is ON and try again.*try another adapter/],
    ['Vehicle returned NO DATA for "0105" (parameter not supported, or ignition off)', /does not mean the result is clean/],
    // Unplugging the adapter is not the first thing to try when the ignition was switched off.
    ['Timeout waiting for adapter response to "010C" (8000 ms)', /^The adapter stopped answering\. If the ignition was switched off, turn it ON again\. .*Then ask Claude to reconnect.*If that fails, unplug the adapter/],
    ...['0100', '0101'].map(request => [`The vehicle answered that it does not support "${request}" (7F0111)`, /^The car answered, but .*electric car or one of the newest cars.*SAE J1979-2.*a workshop can read them/]),
    ['Adapter connection is unusable: Serial adapter connection closed', /plugged in/],
    ['connect ECONNREFUSED 192.168.0.10:35000', /WiFi network.*before joining, set up a second internet connection/],
    ['Timed out after 10000 ms connecting to the adapter at tcp:192.168.0.10:35000.', /WiFi network/],
    ['Adapter rejected ATE0: 12.4V', /find_adapter has already named this device, try once more; if that fails too, obd2-mcp cannot use it/],
    // "?" is how an ELM327 answers what it does not know. So this is no wrong port, and no fault of the car.
    ...['ATSP0', 'ATH1'].map(command => [`Adapter rejected ${command}: ?`, /^The adapter does not know a command.*Try once more\. .*the adapter and not the car/]),
    ['Invalid adapter identity: ?', /find_adapter[^.]*list_serial_ports\.$/],
    ['read ECONNRESET', /ask Claude to reconnect/],
    ...['"0101": 410183076504 | 410181040000', '"0A": 4A 00 | 4A 00', '"020200": 4202000420 | 4202000000 | 4202000000'].map(text => [`Ambiguous or invalid response to ${text}`, /More than one control module.*not a fault/]),
    // The older protocols number the lines of a VIN. The same number twice: two modules. Otherwise a line is missing or damaged.
    ...['49020100000031 | 49020100000031 | 49020248474643', '49 02 01 00 00 00 31 | 49 02 02 48 47 46 43 | 49 02 01 00 00 00 31'].map(text => [`Ambiguous or invalid response to "0902": ${text}`, /More than one control module.*not a fault.*read_dtcs.*read the number again/]),
    ...['49020100000031 | 49020332463536', '49 02 01 00 00 00 31 | 49 02 02 48 47'].map(text => [`Ambiguous or invalid response to "0902": ${text}`, /lost on the way.*Read again/]),
    ...['Incomplete VIN response. Its form', 'Invalid or ambiguous VIN response. Its form', 'Invalid or incomplete VIN response. Its form'].map(text => [text, /neither a complete VIN nor a chassis number.*Read again\..*registration document.*not the number/]),
    ...['a second read did not match', 'a second read with headers did not match (4100 | 4100, then 4100)'].map(text => [`Ambiguous response to "0902": ${text}`, /not give the same answer twice.*Read again/]),
    // A whole answer to another request, or only a part of the right one.
    ...['Unexpected response to "0105": 410C0BB8', 'Unexpected response to "07": 43 01 04 20', 'Unexpected response to "0101": 014 | 0:490201314847', 'Invalid response to "0101": Unexpected answer from 7E8: 410C0BB8', 'Unexpected answer to ATRV: 410C0BB8'].map(text => [text, /does not fit the request.*out of step.*reconnect/]),
    ...['"0105": 4105', '"020C00": 420C001F4', '"03": 4301042', '"0105": 1057B', '"0105": 41057'].map(text => [`Unexpected response to ${text}`, /lost on the way.*Read again/]),
    ['Ambiguous response to "03": 2 control modules answered (10, 18); their codes are not combined', /More than one control module.*not a fault/],
    ...['Incomplete DTC response: a part of the answer is missing', 'Incomplete multi-frame response to "03"', 'Ambiguous multi-frame response to "03"', 'Invalid frame sequence for "0902"', 'Ambiguous DTC response: unexpected trailing data',
      'Incomplete stored DTC response: vehicle reports 3 code(s), received 2'].map(text => [text, /lost on the way.*says nothing about the car\. Read again/]),
    ...['Unexpected response to "03": the car', 'Invalid response to "0105": 7E8', 'Not every control module could be read (7E8 stored_dtcs: 7E8'].map(text => [`${text} asked for more time (7F0378), but its answer did not come in time`, /not a fault.*says nothing about the codes.*wait a few seconds and read again/]),
  ]) {
    assert.match(errorHint(message) ?? '', pattern, message);
  }
});

test('at a terminal, no next step speaks of a chat or its tools', () => {
  const timeout = 'Timeout waiting for adapter response to "0101" (8000 ms)';
  for (const [message, expected, connection] of [
    [timeout, /turn it ON again\. .*Then run the command again\. If that fails, unplug the adapter for a few seconds/],
    [timeout, /Do not pair it in the Bluetooth settings\. Then run the command again/, 'ble:d2e2f3010203'],
    ['connect ECONNREFUSED 192.168.0.10:35000', /on the adapter's own WiFi network \([^)]*\)\. Then check the address/],
    ['Adapter error for "010C": CAN ERROR', /push it back in fully and run the command again; after that, try another adapter/],
    ['Unexpected response to "0105": 410C0BB8', /out of step\. Run the command again\. If it keeps happening/],
    ['Adapter rejected ATE0: 12.4V', /look at obd2-mcp --list-ports\. If the program has found this device by itself, try once more/],
    ['Adapter rejected ATSP0: ?', /this does not work with it, and searching for the adapter again does not help\.$/],
    ['Invalid adapter identity: ?', /look at obd2-mcp --list-ports\.$/],
    ['Ambiguous response to "0105": 2 control modules answered (6E, 7A)', /The codes of every module can be read all the same\. For the other readings/],
  ]) {
    const hint = atTerminal(errorHint(message, connection));
    assert.match(hint, expected, message);
    assert.doesNotMatch(hint, /Claude|reconnect|find_adapter|list_serial_ports|read_dtcs/, message);
  }
  const other = errorHint('Adapter error for "0101": UNABLE TO CONNECT');
  assert.equal(atTerminal(other), other);
});

test('a Bluetooth LE adapter gets its own next step, without pairing', () => {
  const timeout = 'Timeout waiting for adapter response to "0101" (8000 ms)';
  for (const hint of [errorHint(timeout, 'ble:d2e2f3010203'), errorHint('Bluetooth LE adapter connection closed'), errorHint('Bluetooth LE adapter is not connected')]) {
    assert.match(hint, /ignition is on.*close to the computer.*no phone app is connected.*Do not pair it/);
    assert.doesNotMatch(hint, /still paired/);
  }
  assert.match(errorHint(timeout, 'serial:COM5@38400'), /for Bluetooth, that it is still paired/);
  assert.match(errorHint('Adapter error for "0101": UNABLE TO CONNECT', 'ble:d2e2f3010203'), /ignition ON/);
});

test('errors that already explain the next step, or are unknown, get no extra hint', () => {
  assert.equal(errorHint('Could not open serial:COM9: File not found. Check the port name. See docs/troubleshooting.md.'), undefined);
  assert.equal(errorHint('The "serialport" package is not installed (it is an optional dependency).'), undefined);
  assert.equal(errorHint('Something new happened'), undefined);
  for (const text of ['7F0112', '(empty)']) assert.equal(errorHint(`Unexpected response to "0105": ${text}`), undefined, text);
  assert.equal(errorHint('Ambiguous or invalid response to "0101": 0101 | 410183076504'), undefined);
});

test('after a failed request to clear codes, the next step is to read them again, unless the car was not reached', () => {
  for (const message of [
    'Adapter error for "04": STOPPED',
    'Ambiguous or invalid response to "04": 44 | 7F 04 22 <RX ERROR',
    'Vehicle returned NO DATA for "04" (parameter not supported, or ignition off)',
    'Timeout waiting for adapter response to "04" (8000 ms)',
    'Serial adapter connection closed',
    'Bluetooth LE adapter did not accept the data: Write not permitted', // a part may have gone out before
    'read ECONNRESET',
  ]) assert.match(clearingHint(message) ?? '', /^It is not certain whether the codes were cleared\. Read the codes again/, message);
  for (const message of [
    'Adapter error for "04": UNABLE TO CONNECT',
    'Adapter error for "04": BUS INIT: ...ERROR',
    'Adapter error for "04": CAN ERROR (not sent: the adapter has just searched for the vehicle)',
    'Adapter connection is unusable: Timeout waiting for adapter response to "04" (8000 ms)',
    'Adapter rejected ATE0: ?',
    'connect ECONNREFUSED 192.168.0.10:35000',
  ]) assert.equal(clearingHint(message), undefined, message);
});

test('a tool error keeps the original text and adds the hint', async t => {
  for (const text of ['UNABLE TO CONNECT', 'BUS INIT: ...ERROR']) {
    const mock = new MockTransport();
    const transport = {
      describe: () => 'serial:/dev/fake@38400', open: () => mock.open(), close: () => mock.close(),
      sendRaw: async command => (command === '0101' ? `${text}\r` : mock.sendRaw(command)),
    };
    const server = buildServer(new Elm327(transport), false);
    const client = new Client({ name: 'hint-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    t.after(async () => { await client.close(); await server.close(); });
    const result = await client.callTool({ name: 'read_dtcs', arguments: {} });
    assert.equal(result.isError, true);
    const data = JSON.parse(result.content[0].text);
    assert.ok(data.error.includes(text), data.error);
    assert.match(data.hint, /ignition ON/);
  }
});

test('live data: the next step is given when no value could be read, and fits the cause', async t => {
  const read = async (answers, pids) => {
    const mock = new MockTransport();
    const transport = {
      describe: () => 'serial:COM5@38400', open: () => mock.open(), close: () => mock.close(),
      sendRaw: async command => {
        const answer = command.startsWith('AT') ? undefined : answers(command);
        if (answer instanceof Error) throw answer;
        return answer ?? mock.sendRaw(command);
      },
    };
    const server = buildServer(new Elm327(transport), false);
    const client = new Client({ name: 'hint-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    t.after(async () => { await client.close(); await server.close(); });
    return JSON.parse((await client.callTool({ name: 'read_live_data', arguments: { pids } })).content[0].text).hint;
  };
  assert.match(await read(() => new Error('Timeout waiting for adapter response to "010C" (8000 ms)'), ['rpm', 'coolant_temp']), /ignition was switched off, turn it ON again/);
  assert.match(await read(() => 'UNABLE TO CONNECT\r', ['rpm']), /Turn the ignition ON/);
  assert.match(await read(() => 'NO DATA\r', ['rpm']), /may not support this reading/);
  assert.equal(await read(command => (command === '010C' ? 'NO DATA\r' : undefined), ['rpm', 'coolant_temp']), undefined, 'the car answers');
  assert.equal(await read(() => undefined, ['no_such_sensor']), undefined);
  const lost = 'Adapter connection is unusable: Timeout waiting for adapter response to "0105" (8000 ms)';
  assert.match(await read(command => (command === '010C' ? undefined : new Error(lost)), ['rpm', 'coolant_temp', 'throttle']), /stopped answering.*the reconnect tool/, 'the link broke behind the first value');
});
