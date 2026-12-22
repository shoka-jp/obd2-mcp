import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MockTransport } from '../dist/mock.js';
import { runCheck, scrub, REPORT_FORM } from '../dist/check.js';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));

test('scrub removes addresses, ports and VIN-like text', () => {
  assert.equal(scrub('connect ECONNREFUSED 192.168.0.10:35000'), 'connect ECONNREFUSED <address>');
  assert.equal(scrub('Could not open serial:/dev/ttyUSB0@38400: busy'), 'Could not open <port>: busy');
  assert.equal(scrub('COM7 timed out'), '<port> timed out');
  assert.equal(scrub('VIN 1HGFC2F56GA000042 read'), 'VIN <VIN> read');
  assert.equal(scrub('Opening ble:d2e2f3010203 took too long'), 'Opening <device> took too long');
  assert.equal(scrub('ble:D2:E2:F3:01:02:03 and e7810a71-73ae-499d-8c15-faa9aef0c3f2'), '<device> and <device>');
  assert.ok(scrub('x'.repeat(500)).length <= 160);
});

test('a check of the simulated car: every step, read-only, marked simulated', async () => {
  const mock = new MockTransport('catalyst');
  const sent = [];
  const transport = { describe: () => mock.describe(), open: () => mock.open(), close: () => mock.close(), sendRaw: c => { sent.push(c); return mock.sendRaw(c); } };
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
  assert.match(text, /\| Monitor tests \(06 with headers\) \| OK: 6 pass, 1 fail, 0 not run, misfire counts for 4 cylinders \|/);
  assert(!sent.includes('0902'), 'no VIN');
  assert(!sent.includes('04'), 'no clearing');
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
  assert.match(text, /\nWhat to try for the first failed step: The adapter is working but could not talk to the car\. .*docs\/troubleshooting\.md\n/);
  assert.doesNotMatch(text, /The adapter did not answer/);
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
});

test('a check with no failed step adds no next-step line', async () => {
  const text = await runCheck({ transport: new MockTransport('healthy'), mock: true, kind: 'mock', how: 'test' });
  assert.doesNotMatch(text, /What to try/);
});

function run(args) {
  const env = { ...process.env };
  delete env.OBD2MCP_CONNECTION;
  return spawnSync(process.execPath, [entry, ...args], { env, encoding: 'utf8', timeout: 20000 });
}

test('the --check command', () => {
  const ok = run(['--check', '--connection', 'mock']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /### obd2-mcp check/);
  assert.match(ok.stderr, /read-only; no VIN, no clearing/);
  assert.match(run(['--check', '--demo']).stderr, /--check cannot be combined with --demo/);
  assert.match(run(['--wifi']).stderr, /--wifi requires --check/);
  assert.match(run(['--ble']).stderr, /--ble requires --check/);
  assert.match(run(['--help']).stdout, /obd2-mcp --check \[--connection <spec>\] \[--wifi\]/);
});
