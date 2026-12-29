// obd2-mcp --report: the report without an AI app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockTransport } from '../dist/mock.js';
import { loadReports } from '../dist/history.js';
import { BELOW, notFound, readReport } from '../dist/read-report.js';
import { carWith, ENGINE, GEARBOX, says } from './car-fakes.mjs';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const folder = t => {
  const path = mkdtempSync(join(tmpdir(), 'obd2-report-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
};
const real = transport => ({ transport, mock: false, kind: 'test', how: 'test' });
const env = { ...process.env, OBD2MCP_CONNECTION: '', OBD2MCP_REPORT_DIR: '' };
const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 60000, env });

test('the report of a car is shown and kept as text and as data, without its number', async t => {
  const dir = join(folder(t), '車の レポート'); // made when it is needed
  const steps = [];
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'], permanent: ['P0420'] }) } });
  const { text, saved, problem } = await readReport(real(car), 'ja', dir, step => steps.push(step));
  assert.equal(problem, undefined);
  assert.match(text, /^# 車両診断レポート\n[^]*記録されたコード：P0420/);
  assert.doesNotMatch(text, /このセッション/, 'there is only one');
  assert.deepEqual(readdirSync(dir).sort(), [...saved].sort());
  const [readable, data] = saved;
  assert.equal(readable, data.replace(/\.json$/, '.txt'));
  assert.equal(readFileSync(join(dir, readable), 'utf8'), text);
  // A server with this folder finds the report, and does not stumble over the text file.
  assert.deepEqual(loadReports(dir, 10).map(({ file }) => file), [data]);
  assert.match(steps[0], /Reading trouble codes \(1 of 5\)/);
  assert.ok(!car.sent.includes('0902') && !car.sent.includes('04'), 'neither the number of the car nor clearing');
});

test('without a folder nothing is written; the simulated car is never kept', async t => {
  assert.deepEqual((await readReport(real(new MockTransport('healthy')), 'en', undefined)).saved, []);
  const dir = folder(t);
  const { saved, text } = await readReport({ ...real(new MockTransport('catalyst')), mock: true }, 'en', dir);
  assert.deepEqual([saved, readdirSync(dir)], [[], []]);
  assert.match(text, /simulated/i);
});

test('a folder that cannot be used does not cost the report', async t => {
  const file = join(folder(t), 'file');
  writeFileSync(file, '');
  const { text, saved, problem } = await readReport(real(new MockTransport('catalyst')), 'en', join(file, 'inside'));
  assert.match(text, /P0420/);
  assert.deepEqual(saved, []);
  assert.match(problem, /Could not save the report/);
});

test('when nothing was read, there is a reason and a next step for a terminal, and no empty report is kept', async t => {
  const dir = folder(t);
  const silent = { ...carWith({ '7E8': {} }), open: async () => { throw new Error('connect ECONNREFUSED 192.168.0.10:35000'); } };
  const refused = await readReport(real(silent), 'en', dir);
  assert.deepEqual(refused.saved, []);
  assert.match(refused.problem, /^connect ECONNREFUSED .*\nCould not reach the WiFi adapter\. This computer must be on the adapter's own WiFi network/);
  // The adapter answers, the car does not.
  const none = await readReport(real(carWith({ '7E8': {} })), 'en', dir);
  assert.match(none.problem, /NO DATA for "0101".*\nThe car did not answer this request\. Make sure the ignition is ON/);
  for (const { text, problem } of [refused, none]) {
    assert.equal(text, undefined);
    assert.doesNotMatch(problem, /Claude|--report/, 'no advice to do what was just done');
  }
  assert.deepEqual(readdirSync(dir), []);
});

test('in Japanese, what to do comes first, and the error follows as it is', async t => {
  const problem = async (error, connection = 'serial:COM3@38400') => (await readReport(real({ ...carWith({ '7E8': {} }), describe: () => connection, open: async () => { throw new Error(error); } }), 'ja', undefined)).problem;
  assert.match(await problem('connect ECONNREFUSED 192.168.0.10:35000', 'tcp:192.168.0.10:35000'), /^WiFiアダプタにつながりませんでした。.*tcp:192\.168\.0\.10:35000 です。\nエラーの原文（英語）：connect ECONNREFUSED 192\.168\.0\.10:35000$/);
  assert.match(await problem('Could not open serial:COM3: Opening COM3: Access denied. Another program may be using the port. See docs/troubleshooting.md.'), /^ほかのプログラムがこのポートを使っている.*\nエラーの原文（英語）：Could not open serial:COM3/);
  assert.match(await problem('Something new'), /^アダプタが奥まで挿さっているか.*もう一度実行してください。\nエラーの原文（英語）：Something new$/);
  assert.match((await readReport(real(carWith({ '7E8': {} })), 'ja', undefined)).problem, /^車がこの問い合わせに答えませんでした。.*「異常なし」という意味ではありません。\nエラーの原文（英語）：.*NO DATA/);
  const file = join(folder(t), 'file');
  writeFileSync(file, '');
  assert.match((await readReport(real(new MockTransport('catalyst')), 'ja', join(file, 'inside'))).problem, /^レポートを保存できませんでした（[A-Z]+）。$/);
});

test('below a report with codes stands the page that explains them, with the codes where a browser keeps them', async t => {
  const kept = await readReport(real(new MockTransport('catalyst')), 'en', folder(t));
  assert.deepEqual([kept.codes, kept.saved.length], [['P0420'], 2], 'also when the report is kept as a file');
  const several = await readReport(real(new MockTransport('catalyst')), 'en', undefined), none = await readReport(real(new MockTransport('healthy')), 'en', undefined);
  assert.deepEqual([several.codes, none.codes], [['P0420'], []], 'stored, seen once and permanent: each code once');
  // The lists of single modules, an incomplete one, codes seen once, and a freeze frame when no list could be read.
  const codesOn = async modules => (await readReport(real(carWith(modules)), 'en', undefined)).codes;
  assert.deepEqual(await codesOn({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'], pending: ['P0301'] }) }, '7E9': { ...GEARBOX, ...says({ stored: ['P0740', 'P0750', 'P0755'] }), '03': { raw: ['7E9101143'] } } }), ['P0420', 'P0301'], 'one list is damaged');
  assert.deepEqual(await codesOn({ '7E8': { ...ENGINE, ...says({ stored: ['P0171', 'P0300'] }), '0101': '410183076504' } }), ['P0171', 'P0300'], 'the car counts 3 and names 2');
  assert.deepEqual(await codesOn({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'] }), '020200': '4202000420', '03': { raw: ['BUS ERROR'] }, '07': { raw: ['BUS ERROR'] } } }), ['P0420'], 'only the freeze frame names it');
  for (const [lang, page, begin, privacy] of [['en', 'trouble-codes.html', 'Once you are online, this page explains many trouble codes', 'are not sent to the website'], ['ja', 'trouble-codes.ja.html', 'ネットにつながったら、次のページを開いてください', 'サイトには送られません']]) {
    const [said, address, ...more] = BELOW[lang].codes(['P0171', 'P0300']).split('\n');
    assert.ok(said.startsWith(begin) && said.includes(privacy), said);
    assert.deepEqual([address, more], [`https://shoka-jp.github.io/automotive-ai-skills/tools/${page}#P0171,P0300`, []], 'the address stands alone on its line');
  }
  const run = (...options) => spawnSync(process.execPath, [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--report', '--connection', 'mock', ...options], { encoding: 'utf8', env: { ...process.env, OBD2MCP_CONNECTION: '' } });
  const { stdout, stderr } = run();
  assert.match(stderr, /\nOnce you are online, .*\n\S*trouble-codes\.html#P0420\nTo ask about it later/);
  assert.doesNotMatch(stdout, /trouble-codes/, 'the report itself, which a workshop may get, stays as it is');
});

test('when the search finds no adapter, the steps are there in both languages', () => {
  const like = { connection: 'serial:COM5', adapter: 'ACME 9', baud: 115200 };
  const en = notFound('--report', 'en', like), ja = notFound('--report', 'ja', like);
  assert.match(en, /^serial:COM5 answers like an ELM327 adapter, but its name is not known: ACME 9\. If it is yours, run obd2-mcp --report --connection serial:COM5 with the environment variable OBD2MCP_BAUD=115200\nOtherwise no adapter answered\.\n- Plug/);
  assert.match(ja, /^serial:COM5 はELM327アダプタのように応答しましたが、obd2-mcpの知らない名前（ACME 9）です。ご自分のアダプタなら、環境変数 OBD2MCP_BAUD=115200 を設定して、obd2-mcp --report --lang ja --connection serial:COM5 を実行してください。\nほかに応答したアダプタはありません。\n- /);
  assert.match(notFound('--check', 'en'), /^No adapter answered\.\n- Plug the adapter into the car[^]*obd2-mcp --check --connection serial:COM3/);
  assert.match(notFound('--report', 'ja'), /^アダプタが見つかりませんでした。\n- アダプタを車に挿し[^]*--wifi[^]*--ble[^]*obd2-mcp --report --lang ja --connection serial:COM3/);
  // An adapter with Bluetooth LE only is read without the extra package in a browser.
  assert.match(notFound('--report', 'en'), /\n- Bluetooth LE only[^\n]*--ble[^\n]*tools\/obd2-reader\.html in Chrome, on Windows, macOS or an Android phone; do not pair the adapter for it \(nobody has tried it with a real one yet\)\.\n/);
  assert.match(notFound('--check', 'ja'), /\n- Bluetooth LEだけ[^\n]*--ble[^\n]*WindowsかmacOSかAndroidのChromeで [^\n]*tools\/obd2-reader\.ja\.html を開きます。アダプタはペアリングしません（本物のアダプタでは、まだだれも試していません）。\n/);
  for (const text of [en, ja]) assert.equal(text.split('\n').length, 6);
});

test('a slow car is read to the end: nobody gives up in a terminal', async t => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'], permanent: [] }) } });
  const { sendRaw } = car;
  car.sendRaw = async command => { clock += 3000; return sendRaw(command); };
  const { text } = await readReport(real(car), 'en', undefined);
  assert.ok(clock > 100000, `${clock}`);
  assert.match(text, /\| Engine RPM \| 750 rpm \|/);
  assert.match(text, /## Readiness monitors\n\n- Incomplete: /);
  assert.doesNotMatch(text, /45 seconds/);
});

test('what was read before the adapter was lost is kept, without its address', async t => {
  const dir = folder(t);
  const car = carWith({ '7E8': { ...ENGINE, ...says({ stored: ['P0420'], permanent: [] }) }, '7E9': { ...GEARBOX, ...says({ permanent: [] }) } });
  const { sendRaw } = car;
  let gone = false;
  car.sendRaw = async command => { if ((gone ||= command === '0A')) throw new Error('connect EHOSTUNREACH 192.168.0.10:35000 at tcp:janes-car.local:35000 (/home/jane doe/x.js)'); return sendRaw(command); };
  const { text, saved } = await readReport(real(car), 'en', dir);
  assert.match(text, /Stored codes: P0420/);
  for (const name of saved) assert.doesNotMatch(readFileSync(join(dir, name), 'utf8'), /192\.168|jane/, name);
  assert.match(readFileSync(join(dir, saved[1]), 'utf8'), /EHOSTUNREACH <address>/);
});

test('the command: the text on stdout, everything else on stderr, and clear words for wrong options', t => {
  const dir = folder(t);
  const file = join(dir, 'car.txt');
  const { status, stdout, stderr } = run('--report', '--connection', 'mock', '--lang', 'ja', '--record', file);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^# 車両診断レポート\n/);
  assert.doesNotMatch(stdout, /Reading|Recorded|後で聞く/);
  assert.match(stderr, /Reading live data \(4 of 5\)…\n[^]*後で聞くときは、この文章をコピーして、.*--save car-reports を付けると、ファイルにも残ります。\nRecorded in /);
  assert.match(readFileSync(file, 'utf8'), /^# .* recording of --report · simulated car\n/);
  assert.match(run('--report', '--connection', 'mock', '--save', dir).stderr, /The report of a simulated car is not kept\.\nTo ask about it later, copy this text into a chat with Claude or another AI app\.\n$/);
  const failed = run('--report', '--connection', 'tcp:127.0.0.1:1');
  assert.deepEqual([failed.status, failed.stdout], [1, '']);
  assert.match(failed.stderr, /Nothing could be read, so there is no report\.\n.*ECONNREFUSED[^]*\nIf that does not help, obd2-mcp --check shows which step fails, and what can be said about the adapter\.\n$/);
  assert.match(run('--report', '--connection', 'tcp:127.0.0.1:1', '--lang', 'ja').stderr, /\n何も読み取れなかったため、レポートはありません。\nWiFiアダプタにつながりませんでした。.*\nエラーの原文（英語）：.*ECONNREFUSED.*\nそれでも読めないときは、obd2-mcp --check を実行してください。.*\n$/);
  for (const [args, expected] of [
    [['--report', '--check'], /--check cannot be combined with --report/],
    [['--report', '--demo'], /--report cannot be combined with --demo/],
    [['--report', '--lang', 'fr'], /--lang requires en or ja/],
    [['--report', '--save'], /--save needs the name of a folder/],
    [['--report', '--save', '--lang', 'ja'], /--save needs the name of a folder/],
    [['--report', '--save', 'a', '--save', 'b'], /Specify --save only once/],
    [['--report', '--save', file], /car\.txt is a file, not a folder/],
    [['--save', 'x'], /--save requires --report/],
    [['--check', '--lang', 'ja'], /--check cannot be combined with --lang/],
    [['--check', '--save', 'x'], /--check cannot be combined with --save/],
    [['--list-ports', '--report'], /--list-ports cannot be combined with --report/],
    [['--wifi'], /--wifi requires --check or --report/],
    [['--lang', 'ja'], /--lang requires --demo --summary or --report/],
  ]) {
    const wrong = run(...args);
    assert.equal(wrong.status, 1, args.join(' '));
    assert.match(wrong.stderr, expected, args.join(' '));
    assert.doesNotMatch(wrong.stderr, /\n {4}at |Looking for/, args.join(' '));
  }
  assert.ok(!existsSync('a'));
});

test('after reading a real car, the last line is about the adapter: it comes out before the next drive', async t => {
  const dir = folder(t);
  const car = new MockTransport('healthy');
  const adapter = createServer(socket => {
    socket.on('error', () => {});
    socket.on('data', async data => { for (const command of data.toString('latin1').split('\r').filter(Boolean)) socket.write(`${await car.sendRaw(command)}>`); });
  }).listen(0, '127.0.0.1');
  t.after(() => adapter.close());
  await once(adapter, 'listening');
  const read = async (...args) => {
    const child = spawn(process.execPath, [entry, '--report', '--connection', `tcp:127.0.0.1:${adapter.address().port}`, ...args], { env, timeout: 60000 });
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', text => { out[name] += text; });
    const [status] = await once(child, 'close');
    assert.equal(status, 0, out.stderr);
    return out;
  };
  const en = 'When you are done, switch the ignition off and unplug the adapter before you drive. It can get in the way of your feet and, left in, drain the battery.';
  const ja = '終わったらイグニッションをOFFにし、走る前にアダプタを抜いてください。足もとのじゃまになり、挿したままだとバッテリーが上がることもあります。';
  const plain = await read();
  assert.ok(plain.stderr.endsWith(`With --save car-reports it is also kept as a file.\n${en}\n`), plain.stderr);
  const kept = await read('--lang', 'ja', '--save', dir, '--record', join(dir, 'recording.txt'));
  assert.match(kept.stderr, /\nフォルダ .* に保存しました：.*\n後で聞くときは、.txtのファイルを、.*\nRecorded in .*\n終わったら/);
  assert.ok(kept.stderr.endsWith(`\n${ja}\n`), kept.stderr);
  // A workshop gets the report, and it is read again weeks later: there the sentence would be wrong.
  const files = readdirSync(dir).filter(name => name !== 'recording.txt').map(name => readFileSync(join(dir, name), 'utf8'));
  assert.equal(files.length, 2);
  for (const text of [plain.stdout, kept.stdout, ...files]) assert.doesNotMatch(text, /unplug|抜い/i);
  assert.doesNotMatch(run('--report', '--connection', 'mock').stderr, /unplug/);
  assert.doesNotMatch(run('--report', '--connection', 'tcp:127.0.0.1:1').stderr, /unplug/, 'nothing was read: this is not the end');
});
