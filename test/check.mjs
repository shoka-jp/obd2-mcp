import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BleTransport } from '../dist/ble.js';
import { MockTransport } from '../dist/mock.js';
import { runCheck, scrub, REPORT_FORM } from '../dist/check.js';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));

test('scrub removes addresses, ports and text like a VIN or a chassis number', () => {
  assert.equal(scrub('connect ECONNREFUSED 192.168.0.10:35000'), 'connect ECONNREFUSED <address>');
  assert.equal(scrub('connect ECONNREFUSED fe80::1:35000'), 'connect ECONNREFUSED <address>');
  assert.equal(scrub('getaddrinfo ENOTFOUND janes-car.local'), 'getaddrinfo ENOTFOUND <address>');
  assert.equal(scrub('Timed out after 5000 ms connecting to the adapter at tcp:janes-car.local:35000. Check it.'), 'Timed out after 5000 ms connecting to the adapter at <address>. Check it.');
  assert.equal(scrub('Could not open serial:/dev/ttyUSB0@38400: busy'), 'Could not open <port>: busy');
  assert.equal(scrub('getaddrinfo EAI_FAIL janes-car.local. Check it.'), 'getaddrinfo EAI_FAIL <address>. Check it.');
  assert.equal(scrub('connect ETIMEDOUT 2001:db8:0:1:2:3:4:5:35000 - Local (:::0)'), 'connect ETIMEDOUT <address> - Local (<address>)');
  assert.equal(scrub('Could not open serial:/dev/serial/by-path/pci-0000:00:14.0-usb-0:3:1.0-port0: gone'), 'Could not open <port>: gone');
  assert.equal(scrub('expected serial:<path> or tcp:<host>:<port>'), 'expected serial:<path> or tcp:<host>:<port>');
  assert.equal(scrub('0:490201 | 1:43463235'), '0:490201 | 1:43463235', 'the lines of an answer are no address');
  assert.equal(scrub('0:4301:0113, at 12:53:07'), '0:4301:0113, at 12:53:07', 'nor are two joined lines, or a time');
  assert.equal(scrub('COM7 timed out'), '<port> timed out');
  assert.equal(scrub('VIN 1HGFC2F56GA000042 read'), 'VIN <VIN> read');
  assert.equal(scrub('ABC12-1234567 and (AB1-234567) read'), '<chassis number> and (<chassis number>) read');
  assert.equal(scrub('Opening ble:d2e2f3010203 took too long'), 'Opening <device> took too long');
  assert.equal(scrub('ble:D2:E2:F3:01:02:03 and e7810a71-73ae-499d-8c15-faa9aef0c3f2'), '<device> and <device>');
  assert.equal(scrub('unknown peripheral d2e2f3010203'), 'unknown <device>');
  // A long text ends between two words, and without a hint that would point to nothing.
  assert.equal(scrub(`Could not open serial:COM7: ${'busy '.repeat(40)}`), `Could not open <port>: ${'busy '.repeat(27).trim()}…`);
  assert.equal(scrub('Could not open serial:COM7: busy. Close it first. See docs/troubleshooting.md.'), 'Could not open <port>: busy. Close it first.');
  // Text without spaces, such as a message of a Japanese Windows, is cut instead of lost. The full stop behind a port stays.
  assert.match(scrub(`Could not open /dev/ttyUSB0. ${'操作を完了できません。'.repeat(30)}`), /^Could not open <port>\. (操作を完了できません。){10}.{0,30}…$/);
  assert.ok(scrub('x'.repeat(500)).length <= 160);
});

test('scrub removes file paths, which often contain the name of the user', () => {
  for (const [text, expected] of [
    ["Cannot find module '@stoprocent/bluetooth-hci-socket'\nRequire stack:\n- /home/jane.doe/obd2-mcp/node_modules/x/hci.js", "Cannot find module '@stoprocent/bluetooth-hci-socket' Require stack: - <path>"],
    ["dlopen(/Users/jane doe/My Car/node.napi.node, 0x0001): tried: '/Users/jane doe/x' (no such file)", "dlopen(<path>: tried: '<path>' (no such file)"],
    ['loaded from: C:\\Users\\Jane Doe\\obd2-mcp\\node_modules', 'loaded from: <path>'],
    ["Cannot find module 'C:\\Users\\Jane O'Neil\\x.js' (1)", "Cannot find module '<path>' (1)"],
    ['open \\\\jane-pc\\share\\x', 'open <path>'],
    ['at file:///C:/Users/Jane%20Doe/dist/ble.js:12:3', 'at <path>:<path>:12:3'],
    ['at file:///home/jane/dist/ble.js:12:3', 'at <path>:12:3'],
    ['at /org/bluez/hci0/dev_D2_E2_F3_01_02_03', 'at <path>'],
  ]) {
    assert.equal(scrub(text), expected);
    assert.doesNotMatch(scrub(text), /jane|doe|neil/i);
  }
  // Slashes that do not begin a path, and the services a user should report, stay.
  for (const kept of ['See docs/troubleshooting.md', 'https://github.com/shoka-jp/obd2-mcp', 'read / write 12 km/h', '(services: 180a, 6e400001b5a3f393e0a9e50e24dcca9e)', 'Unexpected response to "0100": 4100BE3EB813', 'ELM327 v1.5, ISO 15765-4, P0420-1']) assert.equal(scrub(kept), kept);
});

test('a check of the simulated car: every step, read-only, marked simulated', async () => {
  const mock = new MockTransport('catalyst');
  const sent = [];
  let closed = false;
  const transport = { describe: () => mock.describe(), open: () => mock.open(), close: () => { closed = true; return mock.close(); }, sendRaw: c => { sent.push(c); return mock.sendRaw(c); } };
  const text = await runCheck({ transport, mock: true, kind: 'mock', how: 'test' });
  assert.match(text, /^### obd2-mcp check\n/);
  assert.match(text, /- Connection: mock \(test\)/);
  assert.match(text, /- Adapter: ELM327 v1\.5/);
  assert.match(text, /- Protocol: ISO 15765-4 CAN \(11-bit ID, 500 kbaud\)/);
  assert.match(text, /\*\*Simulated vehicle: this is not a real setup\.\*\*/);
  for (const step of ['Adapter answers', 'Supported sensors', 'Trouble codes', 'Permanent codes', 'Freeze frame', 'Readiness', 'Control modules', 'Monitor tests']) {
    assert.match(text, new RegExp(`\\| ${step}[^|]*\\| OK`), step);
  }
  assert.ok(text.includes(REPORT_FORM));
  assert.match(text, /^Read-only: no VIN or chassis number was read and no codes were cleared\. /m);
  assert.match(text, /\| Monitor tests \(06 with headers\) \| OK: 6 pass, 1 fail, 0 not run, misfire counts for 4 cylinders \|/);
  assert(!sent.includes('0902'), 'no VIN');
  assert(!sent.includes('04'), 'no clearing');
  assert(closed, 'the adapter is closed afterwards');
  assert.doesNotMatch(text, /1HGFC2F56GA000042|mock:catalyst/);
});

test('failures are reported per step without addresses', async () => {
  const mock = new MockTransport('catalyst');
  const transport = {
    describe: () => 'tcp:192.168.0.10:35000', open: () => mock.open(), close: () => mock.close(),
    sendRaw: async c => (c === '0900' ? 'CAN ERROR 192.168.0.10\r' : c === '0A' ? 'NO DATA\r' : mock.sendRaw(c)),
  };
  const text = await runCheck({ transport, mock: false, kind: 'tcp', how: 'test' });
  assert.match(text, /\| Control modules \(09 with headers\) \| failed: Adapter error for "0900": CAN ERROR <address> \|/);
  assert.match(text, /\| Permanent codes \(0A\) \| no answer or not supported \|/);
  assert.match(text, /\| Trouble codes \(03, 07\) \| OK: 1 stored/);
  assert.doesNotMatch(text, /192\.168/);
  assert.doesNotMatch(text, /Simulated vehicle/);
  // The adapter answered; the first failed step has a known hint.
  assert.match(text, /\nWhat to try for the first failed step: The adapter and the car could not exchange clean data\. .*docs\/troubleshooting\.md\n/);
  assert.doesNotMatch(text, /The adapter did not answer/);
});

test('a car that does not answer: the first failed step shows the real cause and what to try next', async t => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const requests = [];
  const transport = {
    describe: () => 'serial:COM5@38400', open: async () => {}, close: async () => {},
    sendRaw: async c => {
      if (c.startsWith('AT')) return { ATZ: 'ELM327 v2.3\r', ATI: 'ELM327 v2.3\r', ATRV: '12.3V\r', ATDPN: 'A0\r' }[c] ?? 'OK\r';
      requests.push(c);
      clock += 12000;
      return 'SEARCHING...\rUNABLE TO CONNECT\r';
    },
  };
  const text = await runCheck({ transport, mock: false, kind: 'serial', how: 'test' });
  assert.match(text, /\| Adapter answers \(ATZ, ATI\) \| OK \|/);
  assert.match(text, /\| Supported sensors \(0100 onwards\) \| failed: Adapter error for "0100": UNABLE TO CONNECT \|/);
  assert.match(text, /\nWhat to try for the first failed step: The adapter is working but could not talk to the car\. Turn the ignition ON/);
  assert.doesNotMatch(text, /unknown error/);
  assert.deepEqual(requests, ['0100'], 'one protocol search for the whole check');
});

test('sensor support that was read only in part shows what was read, not an unknown error', async () => {
  const mock = new MockTransport('catalyst');
  const transport = {
    describe: () => 'serial:COM5@38400', open: () => mock.open(), close: () => mock.close(),
    sendRaw: async c => (c === '0120' ? 'CAN ERROR\r' : mock.sendRaw(c)),
  };
  const text = await runCheck({ transport, mock: false, kind: 'serial', how: 'test' });
  assert.match(text, /\| Supported sensors \(0100 onwards\) \| OK: [1-9]\d* supported, [1-9]\d* unknown \|/);
  assert.doesNotMatch(text, /unknown error/);
});

test('when the adapter does not answer, the report says what to try next', async () => {
  const closed = { close: async () => undefined, sendRaw: async () => { throw new Error('not open'); } };
  const refused = await runCheck({
    transport: { ...closed, describe: () => 'tcp:192.168.0.10:35000', open: async () => { throw new Error('connect ECONNREFUSED 192.168.0.10:35000'); } },
    mock: false, kind: 'tcp', how: 'test',
  });
  assert.match(refused, /\| Adapter answers \(ATZ, ATI\) \| failed: connect ECONNREFUSED <address> \|/);
  assert.match(refused, /\*\*The adapter did not answer, so the other steps could not run\.\*\* What to try: Could not reach the WiFi adapter\./);
  assert.match(refused, /More: https:\/\/github\.com\/shoka-jp\/obd2-mcp\/blob\/main\/docs\/troubleshooting\.md\n/);
  assert.match(refused, /- Adapter: no answer/);

  // A port that does not exist: the error has no separate hint, so a general next step is given.
  const missing = await runCheck({
    transport: { ...closed, describe: () => 'serial:COM99@38400', open: async () => { throw new Error('Could not open serial:COM99: File not found. Check the port name. See docs/troubleshooting.md.'); } },
    mock: false, kind: 'serial', how: 'test',
  });
  assert.match(missing, /What to try: Check the connection value with obd2-mcp --list-ports, or run obd2-mcp --check without --connection/);
  assert.doesNotMatch(missing, /COM99/);

  // A Bluetooth LE adapter is not a port, and a broken library names folders of this computer.
  const load = async () => { throw new Error('No native build was found for platform=win32\n    loaded from: C:\\Users\\Jane Doe\\obd2-mcp'); };
  const ble = await runCheck({ transport: new BleTransport('d2e2f3010203', { load }), mock: false, kind: 'ble', how: 'test' });
  assert.match(ble, /failed: Could not start Bluetooth LE: No native build was found for platform=win32\. \|/);
  assert.match(ble, /What to try: Check that Bluetooth is on and the extra package is installed.*close to the computer and disconnect it from any phone app/);
  assert.doesNotMatch(ble, /Jane|d2e2f3010203/);
});

test('an adapter that cannot be reached costs one attempt for the whole check', async t => {
  let clock = 0;
  let opens = 0;
  t.mock.method(performance, 'now', () => clock);
  const transport = {
    describe: () => 'tcp:192.168.0.10:35000', close: async () => {}, sendRaw: async () => 'OK\r',
    open: async () => {
      opens++;
      clock += 10000;
      throw new Error('Timed out after 10000 ms connecting to the adapter at tcp:192.168.0.10:35000.');
    },
  };
  const text = await runCheck({ transport, mock: false, kind: 'tcp', how: 'test' }, () => clock);
  assert.equal(opens, 1);
  assert.match(text, /\| Adapter answers \(ATZ, ATI\) \| failed: Timed out after 10000 ms .* \| 10\.0 s \|/);
  assert.equal(text.match(/\| failed: Timed out after 10000 ms .* \| 0\.0 s \|/g).length, 7);
  assert.match(text, /What to try: Could not reach the WiFi adapter\./);
});

test('the check names the engine only as far as the car does', async () => {
  for (const [fuel, engine] of [['41 51 01', 'petrol'], ['41 51 04', 'diesel'], ['NO DATA', 'engine type unknown']]) {
    const mock = new MockTransport('healthy');
    const answers = { '0151': fuel, '0100': '41 00 98 3B 80 11' }; // no ignition timing
    const transport = { describe: () => 'serial:COM5@38400', open: () => mock.open(), close: () => mock.close(), sendRaw: async c => (c in answers ? `${answers[c]}\r` : mock.sendRaw(c)) };
    const text = await runCheck({ transport, mock: false, kind: 'serial', how: 'test' });
    assert.ok(text.includes(`| Readiness (0101) | OK: 8 of 8 complete (${engine}) |`), text);
  }
});

test('the check does not count an incomplete list of stored codes as a whole one', async () => {
  const mock = new MockTransport('catalyst');
  const answers = { '0101': '41 01 82 07 65 04', '03': '43 01 04 20' };
  const transport = { describe: () => 'serial:COM5@38400', open: () => mock.open(), close: () => mock.close(), sendRaw: async c => (c in answers ? `${answers[c]}\r` : mock.sendRaw(c)) };
  assert.match(await runCheck({ transport, mock: false, kind: 'serial', how: 'test' }), /\| Trouble codes \(03, 07\) \| OK: 1 of 2 stored, 0 pending, warning light on \|/);
});

test('a check with no failed step adds no next-step line', async () => {
  const text = await runCheck({ transport: new MockTransport('healthy'), mock: true, kind: 'mock', how: 'test' });
  assert.doesNotMatch(text, /What to try/);
});

function run(args) {
  const env = { ...process.env };
  delete env.OBD2MCP_CONNECTION;
  const result = spawnSync(process.execPath, [entry, ...args], { env, encoding: 'utf8', timeout: 60000 }); // only for one that hangs: a busy Mac needs seconds to start a process
  assert.ifError(result.error);
  return result;
}

test('the --check command', () => {
  const ok = run(['--check', '--connection', 'mock']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /### obd2-mcp check/);
  assert.match(ok.stderr, /read-only; no VIN or chassis number, no clearing/);
  assert.match(run(['--check', '--demo']).stderr, /--check cannot be combined with --demo/);
  assert.match(run(['--wifi']).stderr, /--wifi requires --check/);
  assert.match(run(['--ble']).stderr, /--ble requires --check/);
  assert.match(run(['--help']).stdout, /obd2-mcp --check \[--connection <spec>\] \[--wifi\]/);
});
