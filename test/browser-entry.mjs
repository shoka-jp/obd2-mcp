// The entry for a page in a browser: it works without Node.js and without a package, and sends nothing but questions to the car.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as entry from '../dist/browser.js';

const ENTRY = 'browser.js';
const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
/** Runs a module in the folder of the repository, as a page would load it. */
const run = script => spawnSync(process.execPath, ['--input-type=module', '--eval', script], { cwd: fileURLToPath(root), encoding: 'utf8', timeout: 60000 });

/** The names behind import and export in a compiled file, also behind import(). */
const imports = source => [...source.matchAll(/^\s*(?:import|export)\s(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']|\bimport\s*\(([^)]*)\)/gm)].map(([, name, called]) => name ?? `import(${called})`);

test('every file that it imports is one of this program, with no import from Node.js or a package, and older browsers can read it', () => {
  const found = new Set([ENTRY]);
  for (const name of found) {
    for (const other of imports(read(`dist/${name}`))) {
      assert.match(other, /^\.\/[\w-]+\.js$/, `${name} imports ${other}`);
      found.add(other.slice(2));
    }
  }
  // Safari before 16.4 cannot read a lookbehind or a static block. It then loads nothing at all, not even the simulated cars.
  for (const name of found) assert.doesNotMatch(read(`dist/${name}`), /\(\?<[=!]|\bstatic\s*\{/, name);
  for (const needed of ['readings.js', 'report-text.js', 'web.js', 'vin.js', 'check-car.js', 'recording.js']) assert.ok(found.has(needed), needed);
  for (const other of ['server.js', 'transport.js', 'ble.js', 'history.js', 'check.js', 'record.js']) assert.ok(!found.has(other), other);
  // The test itself sees the others.
  assert.deepEqual(imports('import net from "node:net";\nimport {\n  a,\n} from "zod";\nexport * from "./x.js";\nconst { S } = await import("serialport");'), ['node:net', 'zod', './x.js', 'import("serialport")']);
});

test('it reads every simulated car, and adapters on both interfaces, where the names of Node.js do not exist', () => {
  const { stdout, stderr } = run(`
    const print = console.log;
    for (const name of ['process', 'Buffer', 'setImmediate', 'clearImmediate', 'global']) delete globalThis[name];
    const [{ checkCar, readCar, Recording, renderReport, MockTransport, MOCK_SCENARIOS, verdict, WebSerialTransport, WebBluetoothTransport }, { FakeSerialPort, FakeBluetoothDevice }] = await Promise.all([import('./dist/browser.js'), import('./test/web-fakes.mjs')]);
    const codes = ({ report }) => renderReport(report, 'ja').split('\\n').filter(line => /^- 記録されたコード/.test(line)).join();
    for (const scenario of MOCK_SCENARIOS) {
      for (const command of ['0902', '0904', '090A']) await new MockTransport(scenario).sendRaw(command); // not in a report
      print(scenario, codes(await readCar(new MockTransport(scenario), { mock: true })));
    }
    const car = new MockTransport('catalyst'), answer = command => car.sendRaw(command);
    print('serial', codes(await readCar(new WebSerialTransport(new FakeSerialPort({ answer })))));
    print('ble', codes(await readCar(new WebBluetoothTransport(new FakeBluetoothDevice({ answer })))));
    for (const transport of [new WebSerialTransport(new FakeSerialPort({ answer })), new WebBluetoothTransport(new FakeBluetoothDevice({ answer }))]) {
      const recording = new Recording({ transport });
      print('check', verdict(await checkCar({ transport: recording })), recording.lines[0]);
    }`);
  assert.equal(stderr, '');
  assert.deepEqual(stdout.trim().split('\n').map(line => line.split(' ')[0]), [...entry.MOCK_SCENARIOS, 'serial', 'ble', 'check', 'check']);
  for (const name of ['catalyst', 'serial', 'ble']) assert.match(stdout, new RegExp(`^${name} - 記録されたコード：P0420`, 'm'));
  assert.match(stdout, /\ncheck works # .* · serial \(chosen in the browser\)\ncheck works # .* · ble \(chosen in the browser\)\n$/);
});

test('it asks the adapter and the car only: no clearing, no number of the car', async () => {
  const { checkCar, MOCK_SCENARIOS, MockTransport, readCar, verdict } = entry;
  for (const scenario of MOCK_SCENARIOS) {
    const mock = new MockTransport(scenario);
    const sent = [];
    const adapter = { describe: () => 'test', open: () => mock.open(), close: () => mock.close(), sendRaw: command => { sent.push(command); return mock.sendRaw(command); } };
    const { report } = await readCar(adapter);
    assert.equal(Object.values(report.sections).filter(section => !section.is_error).length, 5, scenario);
    assert.deepEqual(sent.filter(command => !/^(?:AT\w+|01[\dA-F]{2}|02[\dA-F]{2}00|03|07|0A)$/.test(command)), [], scenario);
    // The check asks for the names of the control modules and for the self-tests, too, but not for 0902.
    sent.length = 0;
    assert.equal(verdict(await checkCar({ transport: adapter })), 'works', scenario);
    assert.deepEqual(sent.filter(command => !/^(?:AT\w+|01[\dA-F]{2}|02[\dA-F]{2}00|03|07|0A|06[\dA-F]{2}|09(?:00|04|06|0A))$/.test(command)), [], scenario);
    assert.ok(sent.includes('090A') && sent.includes('0600'));
  }
  // A page gets no way to send a command of its own through what reads the car.
  assert.deepEqual(Object.keys(entry).sort(), ['MOCK_SCENARIOS', 'MockTransport', 'Recording', 'StreamTransport', 'VERSION', 'WebBluetoothTransport', 'WebSerialTransport', 'bleRequest', 'checkCar', 'codesSince', 'compareReports', 'nextStep', 'partsOf', 'probeSerial', 'readCar', 'renderCheck', 'renderComparison', 'renderReport', 'sinceClear', 'verdict', 'verdictText']);
});

test('the examples in docs/browser.md work, in both languages', () => {
  const codes = [...read('docs/browser.md').replaceAll('\r\n', '\n').matchAll(/^```js\n([^]*?)^```$/gm)].map(([, code]) => code);
  assert.equal(codes.length, 6);
  for (const [example, two, check] of [codes.slice(0, 3), codes.slice(3)]) {
    const { stdout, stderr } = run(`
      import { MockTransport as Car } from './dist/mock.js';
      import { FakeBluetoothDevice, FakeSerialPort } from './test/web-fakes.mjs';
      const car = new Car('catalyst'), answer = command => car.sendRaw(command);
      const navigator = { serial: { requestPort: async () => new FakeSerialPort({ answer }) }, bluetooth: { requestDevice: async ({ filters }) => filters.length && new FakeBluetoothDevice({ answer }) } };
      const show = text => console.log(text);
      ${example}
      await read(bluetoothLeAdapter);
      await read(async () => { throw new DOMException("Failed to execute 'requestPort' on 'Serial': No port selected by the user.", 'NotFoundError'); });
      ${check}
      // The page says something also when the check cannot begin, and when it is stopped.
      for (const fake of [{ answer: () => null }, { answer, busy: true }]) await check(async () => { const port = new FakeSerialPort(fake), found = await probeSerial(port, { timeoutMs: 50 }); throw new Error(found.detail); });
      stop.abort();
      await check(serialAdapter);
      ${two}
      const [before, after] = await Promise.all(['catalyst', 'cleared'].map(async name => (await readCar(new Car(name), { mock: true })).report));
      for (const lang of ['en', 'ja']) console.log(JSON.stringify(compare(before, after, lang)));`);
    assert.equal(stderr, '');
    const once = 'Part 1 of 5\\n[^]*?Part 5 of 5\\n# Vehicle diagnostic report\\n[^]*?Stored codes: P0420[^]*?as normal\\.\\n+';
    const checked = 'Step 1 of 9\\n[^]*?Step 9 of 9\\nIt works: .*\\n### obd2-mcp check\\n[^]*?hardware-report\\.yml\\n# obd2-mcp .* recording of --check · serial [^]*?\\n# end\\n';
    const not = 'The adapter does not answer\\. .*\\nCould not connect to the adapter\\. .*\\nYou stopped the reading, .*\\n';
    const compared = '# Before and after\\n[^]*?\\| Stored codes \\| P0420 \\| none \\|[^]*?{"codes":\\[{"code":"P0420","now":"permanent","state":"open"[^]*?"distance_km":12[^]*?\\n# 前と後の比較\\n[^]*?"distance_km":12[^\\n]*\\n';
    assert.match(stdout, new RegExp(`^${once}${once}No adapter was chosen\\. Connect again .*\\n${checked}${not}${compared}$`));
  }
});

test('the version that the program names is that of the package', () => {
  assert.equal(entry.VERSION, JSON.parse(read('package.json')).version, 'src/version.ts names another version than package.json');
});
