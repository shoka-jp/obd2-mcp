// The check as data, for a page in a browser: is it the adapter or the car? test/check.mjs has the same as obd2-mcp --check prints it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkCar, MockTransport, nextStep, Recording, renderCheck, verdict, verdictText } from '../dist/browser.js';
import { PROGRAM, runCheck } from '../dist/check.js';
import { VERDICTS, WHAT_WAS_READ } from '../dist/hints.js';
import { RecordingTransport } from '../dist/record.js';
import { carWith, ENGINE as LISTS_MORE, GEARBOX, says } from './car-fakes.mjs';
import { Replay } from './replay.mjs';

/** Its list (0100) names what it answers, and no more. */
const ENGINE = { ...LISTS_MORE, '0100': '410088180000' };
/** An adapter on this car. `change(command, n)` can give something else than the car for the n-th request, or throw. */
const on = (car, change = () => undefined) => {
  const [sendRaw, sent] = [car.sendRaw.bind(car), []];
  return { sent, closed: false, describe: () => 'serial:browser@38400', open: () => car.open(), async close() { this.closed = true; }, sendRaw: async command => { sent.push(command); return change(command, sent.length) ?? sendRaw(command); } };
};
const simulated = change => on(new MockTransport('catalyst'), change);
const plain = (more = {}) => carWith({ '7E8': { ...ENGINE, ...says(more) } });
const two = options => carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0301'], permanent: [] }) }, '7E9': { ...GEARBOX, ...says({ permanent: [] }) } }, options);
/** Two control modules that answer the same questions. */
const alike = (first, second, answers, options) => carWith({ [first]: answers, [second]: answers }, options);
/** An older car whose addresses do not show which module is the engine. Nothing is wrong with it. */
const noEngine = change => on(alike('40', '60', { ...ENGINE, ...says({ can: false }) }), change);
const knowsNot = (...unknown) => command => (unknown.includes(command) ? '?\r\r' : undefined);
const always = text => command => (command.startsWith('AT') ? undefined : `${text}\r\r`);
/** The car answers each question with this code: 11 is "I do not know that", 22 is "not now". */
const refuses = code => command => (command.startsWith('AT') ? undefined : `7F ${command.slice(0, 2)} ${code}\r\r`);
const GONE = 'Serial adapter connection closed: The device has been lost';
/** The connection breaks at this command, and what comes after it fails, too. */
const goneAt = (first, error = GONE) => { let gone = false; return command => { if ((gone ||= command === first)) throw new Error(command === first ? error : `Adapter connection is unusable: ${error}`); }; };
const silentAt = first => goneAt(first, `Timeout waiting for adapter response to "${first}" (8000 ms)`);

const CASES = {
  works: {
    'a car that has everything': () => simulated(),
    'a car that has only what every car has': () => on(plain()),
    'an older car': () => on(carWith({ 10: { ...ENGINE, ...says({ can: false }) } })),
    'an older car without codes, which may leave out their list': () => on(carWith({ 10: { ...ENGINE, ...says({ can: false }), '03': undefined, '07': undefined } })),
    'a car with several control modules': () => on(two()),
    'an adapter that does not know what does not matter': () => simulated(knowsNot('ATI', 'ATRV', 'ATDPN')),
    'a control module with a name of its own kind': () => simulated(command => (command === '090A' ? '7E8 10 17 49 0A 01 FF FF FF\r7E8 21 FF FF FF FF FF FF FF\r7E8 22 FF FF FF FF FF FF FF\r7E8 23 FF FF FF 00 00 00 00\r' : undefined)),
  },
  no_adapter: {
    'another page has the port': () => ({ ...simulated(), open: async () => { throw new Error('Failed to open serial port'); } }),
    'nothing answers': () => simulated(silentAt('ATZ')),
    'a router': () => simulated(command => (command === 'ATE0' ? 'login: \r' : undefined)),
    'it is unplugged while it starts': () => simulated(goneAt('ATL0')),
    'it is unplugged before the car has answered': () => simulated(goneAt('0100')),
    'it says nothing more before the car is asked': () => simulated(goneAt('ATRV')),
  },
  adapter_lacks_commands: {
    'it cannot look for the car': () => simulated(knowsNot('ATSP0')),
    'it cannot leave the headers out': () => simulated(knowsNot('ATH0')),
    'it cannot show them, and one control module answers': () => simulated(knowsNot('ATH1')),
    'it cannot show them, and two answer everything, so that nothing can be read': () => on(alike('7E8', '7E9', { ...GEARBOX, ...says({ stored: ['P0301'] }) }), knowsNot('ATH1')),
    'it says OK, but does not show them, and nothing can be read': () => on(alike('7E8', '7E9', { ...GEARBOX, ...says({ stored: ['P0301'] }) }, { ignoresHeaders: true })),
    'it says OK, but does not show them, and a part can be read': () => on(two({ ignoresHeaders: true })),
  },
  car_silent: {
    'the ignition is off': () => simulated(always('NO DATA')),
    'no protocol fits': () => simulated(always('SEARCHING...\rUNABLE TO CONNECT')),
    'an older car does not wake up': () => simulated(always('BUS INIT: ...ERROR')),
    'nothing but noise': () => simulated(always('CAN ERROR')),
    'the adapter does not come back from the search': () => simulated(silentAt('0100')),
    'empty answers': () => simulated(always('')),
    'the car refuses the usual questions': () => simulated(refuses(11)),
    'the car says "not now"': () => simulated(refuses(22)),
  },
  partly: {
    'it is unplugged after the codes': () => simulated(goneAt('0A')),
    'one value arrives damaged': () => simulated(command => (command === '010C' ? 'CAN ERROR\r\r' : undefined)),
    'the freeze frame arrives cut': () => simulated(command => (command === '020C00' ? '42 0C 00 22\r' : undefined)),
    'the last of the self-tests is lost': () => simulated(command => (command === '0141' ? '41 41 00\r' : undefined)),
    'no live values, but codes': () => simulated(command => (/^01(?!0[01])/.test(command) ? 'NO DATA\r' : undefined)),
    'the warning light is on, but no codes come': () => simulated(command => (/^0[37]$/.test(command) ? 'NO DATA\r' : undefined)),
    'the car does not say whether it has codes': () => on(plain({ '03': undefined })),
    'a value that the car lists does not come': () => simulated(command => (command === '010C' ? 'NO DATA\r' : undefined)),
    'nothing shows which control module is the engine': () => noEngine(),
    'a NUL byte stands in the codes, so that a part may be missing': () => { const car = simulated(); return { ...car, get hadNul() { return car.sent.at(-1) === '03'; } }; },
  },
};

test('is it the adapter or the car? Every verdict, also from a result that was kept as JSON', async () => {
  for (const [expected, cases] of Object.entries(CASES)) for (const [why, transport] of Object.entries(cases)) {
    const result = await checkCar({ transport: transport() });
    assert.equal(verdict(JSON.parse(JSON.stringify(result))), expected, `${why}\n${renderCheck(result)}`);
  }
  assert.deepEqual(Object.keys(CASES).sort(), Object.keys(VERDICTS).sort());
  // What the adapter lacks besides is not the reason. Otherwise a good adapter goes back because the ignition was off.
  for (const [why, transport] of Object.entries(CASES.car_silent)) {
    const adapter = transport();
    const result = await checkCar({ transport: { ...adapter, sendRaw: async command => knowsNot('ATH1')(command) ?? adapter.sendRaw(command) } });
    assert.equal(verdict(result), 'car_silent', `${why}, and no ATH1`);
  }
});

test('wherever the connection breaks or the ignition goes off: first nothing, then a part, and "works" only when all was read', async () => {
  for (const [first, act] of [['no_adapter', () => { throw new Error(GONE); }], ['car_silent', command => (command.startsWith('AT') ? undefined : 'NO DATA\r')]]) {
    const found = [];
    for (let last = 0, asked = 0; asked >= last; last++) {
      const transport = simulated((command, n) => (n > last ? act(command) : undefined));
      const result = await checkCar({ transport });
      asked = transport.sent.length;
      const now = verdict(result);
      if (now !== found.at(-1)) found.push(now);
      const main = result.steps.filter(({ name }) => /supported|live|dtcs|freeze|readiness/.test(name));
      if (now === 'works') assert.ok(main.every(({ read, error }) => read && !error), `${last} requests`);
    }
    assert.deepEqual(found, [first, 'partly', 'works']);
  }
});

test('what the owner reads: what it is, then what to do next, and nothing that sends a good adapter back', async t => {
  const text = async (transport, lang) => verdictText(await checkCar({ transport }), lang);
  const never = { en: /\b(?:broken|defect|faulty|buy|bought|purchase|replace)/i, ja: /壊|こわれ|故障|不良|買|購入|交換/ };
  for (const [found, texts] of Object.entries(VERDICTS)) for (const lang of ['en', 'ja']) assert.doesNotMatch(texts[lang], never[lang], found);
  // That it works does not mean that the car is fine.
  assert.equal(VERDICTS.works.en, 'It works: this adapter and this car understand each other. That says nothing about the state of the car. For that, read its report.');
  assert.match(VERDICTS.works.ja, /^このアダプタは、この車で使えます。車の状態は、この結果からは分かりません。レポートを読んで/);
  // A silent car: the ignition first, then one of the two is changed.
  assert.match(VERDICTS.car_silent.en, /^The adapter answers, but the car does not\. First switch the ignition on .* Still silent\? Try this adapter on another car, or a borrowed one on this car\./);
  assert.match(VERDICTS.car_silent.ja, /^アダプタは応答しますが、車が答えません。まずイグニッションをONにし.*警告灯がつくまで1〜2回押します.*別の車で試すか、借りたアダプタを/);
  // One that refuses the usual questions is not silent: neither the ignition nor a borrowed adapter would help.
  assert.match(await text(simulated(refuses(11)), 'en'), /^The car answers, but not to the usual questions\. .* a workshop can read them\.$/);
  assert.match(await text(simulated(refuses(11)), 'ja'), /^車は応答しましたが、普通の問い合わせには答えません。.*整備工場なら読めます。$/);
  assert.equal(await text(simulated(refuses(22)), 'en'), VERDICTS.car_silent.en);
  assert.equal(await text(simulated(command => (command === '0101' ? '7F 01 11\r' : undefined)), 'en'), VERDICTS.partly.en, 'the rest was read');
  // Nor is one that asks for more time and was not waited for. (The clock runs ahead: nothing has to be waited for here.)
  let clock = 0;
  const { mock } = t.mock.method(performance, 'now', () => (clock += 1600));
  const busy = await checkCar({ transport: simulated(refuses(78)) });
  mock.restore();
  assert.equal(verdict(busy), 'car_silent');
  assert.match(verdictText(busy, 'en'), /^The car was still working on its answer .* That is no fault\./);
  assert.match(verdictText(busy, 'ja'), /^車が答えを用意しているうちに/);
  // Another device was chosen, or the browser may not use it: to push the adapter in would not help.
  const cannotOpen = error => ({ ...simulated(), open: async () => { throw new Error(error); } });
  assert.match(await text(cannotOpen('Could not connect to the Bluetooth LE adapter: No known serial layout on this Bluetooth LE device, so nothing was sent to it'), 'en'), /^This is no adapter that can be used here.* choose another device: /);
  assert.match(await text(CASES.no_adapter['a router'](), 'en'), /^This device answers, but not like an OBD-II adapter\. Connect again and choose another one: /);
  assert.match(await text(CASES.no_adapter['a router'](), 'ja'), /^この機器は応答しましたが、OBD-IIアダプタの答え方ではありません。もう一度つなぎ、別の機器を選んでください。/);
  assert.match(await text(cannotOpen("Failed to execute 'open' on 'SerialPort': Access denied."), 'en'), /^The browser is not allowed to reach the adapter\./);
  assert.equal(await text(CASES.no_adapter['another page has the port'](), 'en'), VERDICTS.no_adapter.en);
  // Neither the adapter nor the car is the reason, unless something else is missing, too.
  assert.match(await text(noEngine(), 'en'), /nothing shows which one is the engine\. That is no fault\./);
  assert.match(await text(noEngine(), 'ja'), /どれがエンジンか分かりません。故障ではありません。/);
  assert.equal(await text(noEngine(command => (command === '020200' ? 'BUS ERROR\r' : undefined)), 'en'), VERDICTS.partly.en);
  // An adapter that lacks something can be good enough for the report.
  for (const lang of ['en', 'ja']) {
    assert.equal(await text(simulated(knowsNot('ATH1')), lang), VERDICTS.adapter_lacks_commands[lang] + WHAT_WAS_READ[lang]);
    assert.equal(await text(simulated(knowsNot('ATSP0')), lang), VERDICTS.adapter_lacks_commands[lang]);
  }
  // A copy that works, works. That it is a copy stands behind it.
  const called = name => on(plain(), command => (/^AT[ZI]$/.test(command) ? `${name}\r` : undefined));
  const copy = { en: /^It works: .* a copy of the chip; that alone is no fault\.$/, ja: /^このアダプタは、この車で使えます。.*互換品ですが、それだけなら問題ありません。$/ };
  for (const lang of ['en', 'ja']) {
    for (const name of ['ELM327 v1.5', 'ELM327 v2.1']) {
      const said = await text(called(name), lang);
      assert.match(said, copy[lang]);
      assert.doesNotMatch(said, never[lang]);
    }
    for (const name of ['ELM327 v2.3', 'OBDII']) assert.equal(await text(called(name), lang), VERDICTS.works[lang]);
    // Beside a fault, the name would be taken for the reason.
    assert.equal(await text(on(plain(), command => (/^AT[ZI]$/.test(command) ? 'ELM327 v1.5\r' : always('NO DATA')(command))), lang), VERDICTS.car_silent[lang]);
  }
});

test('the data: each step with what came of it, and a simulated car that says so by itself', async () => {
  const { steps, ...about } = await checkCar({ transport: new MockTransport('partial') });
  assert.deepEqual(JSON.parse(JSON.stringify(about)), { adapter: 'ELM327 v1.5 (obd2-mcp mock)', started: true, unknown: [], voltage: '14.2V', protocol: 'ISO 15765-4 CAN (11-bit ID, 500 kbaud)', simulated: true, connection: 'mock (chosen in the browser)' });
  assert.deepEqual(steps.map(({ name, read, error }) => [name, read, error]), [
    ['connection_status', true, undefined], ['read_supported_pids', true, undefined], ['read_live_data', true, undefined], ['read_dtcs', true, undefined], ['read_permanent_dtcs', true, undefined],
    ['read_freeze_frame', false, undefined], ['read_readiness', true, undefined], ['read_ecu_info', true, undefined], ['read_monitor_tests', false, undefined],
  ]);
  for (const voltage of ['?', '12V4', '']) assert.equal((await checkCar({ transport: simulated(command => (command === 'ATRV' ? `${voltage}\r` : undefined)) })).voltage, undefined);
  const broken = await checkCar({ transport: simulated(goneAt('0A')) });
  assert.deepEqual([broken.simulated, broken.connection], [false, 'serial (chosen in the browser)']);
  assert.equal(broken.steps.find(({ error }) => error).error, GONE);
  assert.match(nextStep(broken.steps.find(({ error }) => error).error, '', { where: 'page' }), /^The adapter stopped answering\./, 'a page can say more about the step');
  // The table says "0 of 1", as before. A page gets that as an error, too.
  const codes = await checkCar({ transport: CASES.partly['the warning light is on, but no codes come']() }).then(({ steps }) => steps.find(({ name }) => name === 'read_dtcs'));
  assert.deepEqual([codes.read, codes.result, codes.error], [true, 'OK: 0 of 1 stored, unknown pending, warning light on', 'Incomplete list of stored trouble codes: the car counts 1, but sent none']);
  assert.match(nextStep(codes.error, '', { where: 'page' }), /^A part of the car's answer was lost on the way/);
  const { hint } = await checkCar({ transport: simulated(command => ({ '03': 'CAN ERROR\r', '0900': 'UNABLE TO CONNECT\r' })[command]) });
  assert.match(hint, /^The adapter and the car could not exchange clean data\./, 'that of the first step that failed');
});

test('the summary for the issue form is that of --check, without what only somebody at a terminal can do', async () => {
  let clock = 0;
  const now = () => (clock += 100);
  const target = { transport: simulated(command => (/^AT[ZI]$/.test(command) ? 'ELM327 v1.5\r' : command === '0900' ? 'CAN ERROR\r' : undefined)), mock: false, kind: 'serial', how: 'chosen in the browser' };
  const page = renderCheck(await checkCar(target, { now }));
  const terminal = await runCheck(target, now);
  const advice = /^(?:- About this adapter: .*|What to try for the first failed step: .*\n)\n/gm;
  assert.equal(terminal.match(advice).length, 2);
  assert.equal(page, terminal.replace(advice, '').replace(PROGRAM, () => page.split('\n')[2].slice(2)));
  assert.match(page, /^### obd2-mcp check\n\n- obd2-mcp [\d.]+ in a browser\n- Connection: serial \(chosen in the browser\)\n/);
  assert.match(renderCheck(await checkCar({ transport: new MockTransport('healthy') })), /\*\*Simulated vehicle: this is not a real setup\.\*\*/);
  // Two lines of an answer are quoted with "|" between them. In the table that would be one more column.
  const twoLines = renderCheck(await checkCar({ transport: simulated(command => (command === '0101' ? '410181076504\r410100040000\r' : undefined)) }));
  assert.match(twoLines, /^\| Readiness \(0101\) \| failed: [^|]*410181076504 \/ 410100040000 \| \d+\.\d s \|$/m);
});

test('nothing in the data identifies the computer, the network or the car', async () => {
  const late = '014\r0:490201314847\r1:43464332463536\r2:47413030303034\r3:32000000000000\r\r'; // made up
  const result = await checkCar({ transport: simulated(command => {
    if (/^AT[ZI]$/.test(command)) return `${late}OBDII 88:1B:99:0A:1B:2C at 10.1.2.4\r`;
    if (command === '03') throw new Error('connect EHOSTUNREACH 10.1.2.3:35000 at tcp:janes-car.local:35000 (/home/jane doe/x.js)');
    if (command === '010C') return late;
  }) });
  assert.match(result.steps.find(({ name }) => name === 'read_dtcs').error, /^connect EHOSTUNREACH <address> at <address> \(<path>/);
  assert.doesNotMatch(JSON.stringify(result), /10\.1\.2|jane|1B.?99|31 ?48 ?47|43 ?46 ?43|47 ?41 ?30|1HGFC/i);
  // What another program has asked for can arrive late: from a module itself (1A 90, 22 F1 90), in one line on the older protocols, or in small letters.
  const number = '4A484D5A46314336374D53303132333435'; // made up
  for (const [command, answer] of [['0101', `5A90${number}\r`], ['0101', `62F190${number}\r`.toLowerCase()], ['0101', `62F190${number}\r`.replace(/..(?=.)/g, '$& ')], ['0101', `93F1105A90${number}AA\r`], ['0100', `014\r0:490201${number.slice(0, 6)}\r1:${number.slice(6, 20)}\r2:${number.slice(20)}\r`.toLowerCase()], ['090A', `7E8101462F190${number.slice(0, 6)}\r7E821${number.slice(6, 20)}\r7E822${number.slice(20)}\r`]]) {
    const recording = new Recording({ transport: simulated(asked => (asked === command ? answer : undefined)) });
    const data = await checkCar({ transport: recording });
    for (const text of [JSON.stringify(data), renderCheck(data), recording.lines.join('\n')]) assert.doesNotMatch(text, /46 ?31 ?43 ?36|53 ?30 ?31|33 ?34 ?35\b/i, `${command}: ${answer}`);
  }
});

test('an adapter that cannot be started is tried twice, not once for each reading: the owner waits for the answer', async () => {
  const refused = async () => { throw new Error('Failed to open serial port'); };
  for (const [adapter, opening, expected] of [[simulated(knowsNot('ATSP0')), async () => {}, 'adapter_lacks_commands'], [simulated(), refused, 'no_adapter']]) {
    let starts = 0;
    const result = await checkCar({ transport: { ...adapter, open: () => { starts++; return opening(); } } });
    assert.deepEqual([starts, verdict(result), result.steps.length], [2, expected, 9]);
  }
  // One start that fails costs nothing but its own step.
  let failed = false;
  const { steps } = await checkCar({ transport: { ...simulated(), open: async () => { if (!failed) { failed = true; return refused(); } } } });
  assert.deepEqual(steps.filter(({ read }) => !read).map(({ name }) => name), ['connection_status']);
});

test('a fault that nobody has foreseen costs its own step only', async () => {
  let asked = 0;
  const { steps, ...result } = await checkCar({ transport: { ...simulated(), describe: () => { if (++asked === 4) throw new TypeError('no such thing'); return 'serial:x'; } } });
  assert.deepEqual(steps.filter(({ read }) => !read).map(({ name, result }) => [name, result]), [['read_live_data', 'failed: no such thing']]);
  assert.equal(verdict({ steps, ...result }), 'partly');
});

test('a page can show how far the check is, and stop it', async () => {
  const seen = [];
  const { steps } = await checkCar({ transport: simulated() }, { progress: (step, all, name, label) => { seen.push([step, all, name, label]); } });
  assert.deepEqual(seen, steps.map(({ name, label }, i) => [i + 1, 9, name, label]));
  for (const at of [0, 4]) {
    const [stop, transport] = [new AbortController(), simulated()];
    if (!at) stop.abort();
    let sent = 0;
    const error = await checkCar({ transport }, { signal: stop.signal, progress: step => { if (step === at) { stop.abort(); sent = transport.sent.length; } } }).catch(err => err);
    assert.match(error.message, /^The check was stopped/);
    assert.match(nextStep(error.message, '', { where: 'page' }), /^You stopped the reading/);
    assert.deepEqual([transport.sent.length, transport.closed], [sent, true], 'nothing is sent afterwards, and the adapter is free');
  }
});

test('a page can record the conversation: the same lines as in a file, without the number of the car, and they can be played back', async t => {
  t.mock.method(Math, 'random', () => 0.5); // the simulated car idles a little unevenly
  const folder = mkdtempSync(join(tmpdir(), 'obd2-check-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const late = '014\r0:490201314847\r1:43464332463536\r2:47413030303034\r3:32000000000000\r\r'; // made up
  const target = () => ({ transport: simulated(command => (command === 'ATZ' ? `${late}ELM327 v1.5\r` : command === '0A' ? `4A00\r${late}` : undefined)), mock: false, kind: 'test', how: 'test' });
  const clock = () => { let time = 0; return () => (time += 10); };
  const [list, file] = [new Recording(target(), { program: PROGRAM, now: clock() }), new RecordingTransport(target(), join(folder, 'car.txt'), '--check', clock())];
  for (const transport of [list, file]) {
    await checkCar({ transport });
    transport.end();
  }
  const text = `${list.lines.join('\n')}\n`;
  assert.equal(readFileSync(join(folder, 'car.txt'), 'utf8'), text);
  assert.doesNotMatch(text, /3148|4346|4741|^\S+ > (?:09 ?02|04)$/m);
  assert.match(text, /\n# end\n$/);
  const replay = new Replay(text);
  assert.equal(verdict(await checkCar({ transport: replay })), 'partly');
  assert.deepEqual(replay.missing, []);
  assert.match(new Recording({ transport: new MockTransport('healthy') }).lines[0], /^# obd2-mcp [\d.]+ in a browser · recording of --check · simulated car$/);
  assert.match(new Recording({ transport: simulated() }, { command: '--report' }).lines[0], /^# obd2-mcp [\d.]+ in a browser · recording of --report · serial \(chosen in the browser\)$/);
});
