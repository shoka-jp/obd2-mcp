// The next steps for people: in English and Japanese, for a chat, a terminal and a page in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { atTerminal, COPY_OF_THE_CHIP, errorHint, nextStep, ON_A_PAGE, STEPS, VERDICTS, WITH_ADVICE } from '../dist/hints.js';

const LANGUAGES = ['en', 'ja'], PLACES = ['chat', 'terminal', 'page'];
const TIMEOUT = 'Timeout waiting for adapter response to "0101" (8000 ms)';
/** An error for every step, as it is worded where it arises. */
const ERRORS = [
  '7E8 asked for more time (7F0378), but its answer did not come in time', 'Adapter error for "0101": UNABLE TO CONNECT', 'The vehicle answered that it does not support "0101" (7F0111)',
  'Adapter error for "03": STOPPED', 'Adapter error for "010C": CAN ERROR', 'Vehicle returned NO DATA for "0105" (parameter not supported, or ignition off)', TIMEOUT, 'Bluetooth LE adapter connection closed',
  'connect ECONNREFUSED 192.168.0.10:35000', 'Adapter rejected ATSP0: ?', 'Adapter rejected ATE0: 12.4V', 'Invalid adapter identity: ?', 'Incomplete VIN response. Its form',
  'Ambiguous or invalid response to "0902": 49020100000031 | 49020100000031 | 49020248474643', 'Ambiguous or invalid response to "0101": 410183076504 | 410181040000', 'Incomplete multi-frame response to "03"',
  'Ambiguous response to "0105": 2 control modules answered (6E, 7A)', 'Not every control module could be read (7E9 stored_dtcs: something)', 'Ambiguous response to "0902": a second read did not match',
  'Unexpected response to "0105": 4105', 'Unexpected response to "0105": 1057B', 'Unexpected response to "0105": 410C0BB8',
  // Their English text says itself what to do.
  'Could not open serial:/dev/ttyUSB0: Permission denied. … See docs/troubleshooting.md.', 'Could not open serial:COM3: Opening COM3: Access denied. … See docs/troubleshooting.md.', 'Could not open serial:COM9: File not found. … See docs/troubleshooting.md.',
  'The "serialport" package is not installed (it is an optional dependency).', 'Bluetooth LE needs the "@stoprocent/noble" package, which is not installed with obd2-mcp (it is an optional dependency you add yourself).',
  'No known serial layout on this Bluetooth LE device (services: 180f), so nothing was sent to it. … See docs/troubleshooting.md.', 'Bluetooth is off, missing, or this program is not allowed to use it (poweredOff). … See docs/troubleshooting.md.',
  'The Bluetooth LE adapter was not found nearby. … See docs/troubleshooting.md.',
];
/** What a page meets besides: the words of the browser as Chromium 159 has them, those of web.ts, and what must be in the next step. */
const OF_THE_BROWSER = [
  ['The report was stopped before it was complete, so it was not kept.', /^You stopped/, /中止/],
  ["Failed to execute 'requestPort' on 'Serial': No port selected by the user.", /^No adapter was chosen\. Connect again .*OBDII or V-LINK/, /選ばれませんでした.*OBDII/],
  ["Failed to execute 'requestDevice' on 'Bluetooth': User cancelled the requestDevice() chooser.", /^No adapter was chosen/, /選ばれませんでした/],
  ['Bluetooth adapter not available.', /^Bluetooth is off.*Switch Bluetooth on/, /オンにして/],
  ['User denied the browser permission to scan for Bluetooth devices.', /not allowed.*Allow it in the settings/, /許可/], ['User or their enterprise policy has disabled Web Bluetooth.', /not allowed/, /許可/],
  ["Failed to execute 'requestPort' on 'Serial': Access to the feature \"serial\" is disallowed by permissions policy.", /not allowed/, /許可/],
  ['No answer from this device', /^The adapter does not answer\. .*ignition is on.*two entries.*the other one/, /応答しません.*同じ名前が2つ/],
  ['Not an ELM327 adapter: login:', /not like an OBD-II adapter.*choose another one.*OBDII or V-LINK/, /別の機器を選んで/],
  ['Could not connect to the Bluetooth LE adapter: No known serial layout on this Bluetooth LE device, so nothing was sent to it', /nothing was sent to it.*choose another device/, /何も送っていません.*別の機器を選んで/],
  ['Failed to open serial port', /another app or another page is using it, or it is not plugged in/, /ほかのアプリやページが使っているか/],
  ['No connection within 20 seconds', /Unplug it, plug it back in, load this page again/, /抜いて挿し直し、このページを読み込み直して/], ["Failed to execute 'open' on 'SerialPort': A call to open() is already in progress.", /load this page again/, /読み込み直して/],
  ['Could not connect to the Bluetooth LE adapter: Connection Error: Connection attempt failed', /ignition is on.*no other app is connected.*Do not pair/, /ほかのアプリがつながっていない.*ペアリングしないでください/],
  ['Could not connect to the Bluetooth LE adapter: No connection within 20 seconds', /no other app is connected/, /ほかのアプリがつながっていない/],
  ['Serial adapter connection closed: The device has been lost', /^The adapter stopped answering.*connect again.*keep this page open/, /応答しなくなりました.*もう一度つないで.*画面を消さない/],
  ['Bluetooth LE adapter did not accept the data: GATT Server is disconnected. Cannot perform GATT operations. (Re)connect first with `device.gatt.connect`', /^The adapter stopped answering.*Do not pair/, /応答しなくなりました/],
  ['Something new', /Unplug the adapter, plug it back in, load this page again/, /抜いて挿し直し/],
];

test('every next step is there in both languages for a chat, a terminal and a page, and none is missing here', () => {
  const met = new Set();
  for (const message of ERRORS) {
    const own = /See docs\/troubleshooting\.md|optional dependency/.test(message);
    for (const lang of LANGUAGES) for (const where of PLACES) {
      const step = nextStep(message, '', { lang, where });
      if (own && lang === 'en' && where !== 'page') { assert.equal(step, undefined, `the error says it itself: ${message}`); continue; }
      assert.ok(step?.length > 15, `${lang}, ${where}: ${message}`);
      met.add(`${lang} ${where} ${step}`);
      // Names of tools, commands and standards apart, a Japanese step is Japanese.
      const words = step.replace(/https?:\S+|obd2-mcp(?: --[\w-]+)*|docs\/\S+|tcp:\S+|\b(?:Claude(?: Desktop)?|OBD-?II|OBDII|WiFi_OBDII|V-LINK|ELM327|SAE J1979-2|Bluetooth(?: LE)?|WiFi|USB|VIN|ON|Android|iPhone|Windows|macOS|Chrome|Edge|Linux|dialout|serialport|\w+_\w+|reconnect|modules)\b/g, '');
      if (lang === 'ja') assert.doesNotMatch(words, /[A-Za-z]{2,}/, `${where}: ${message}`);
      else assert.doesNotMatch(step, /[\u3000-\u9fff]/, `${where}: ${message}`);
    }
  }
  for (const { when } of [...STEPS, ...WITH_ADVICE]) assert.ok(ERRORS.some(message => when.test(message)), `no error here for ${when}`);
  assert.ok(met.size > 100, `${met.size}`);
});

test('the words of the browser have a next step, too, and on a page there is always one', () => {
  for (const [message, en, ja] of OF_THE_BROWSER) {
    assert.match(nextStep(message, '', { lang: 'en', where: 'page' }), en, message);
    assert.match(nextStep(message, '', { lang: 'ja', where: 'page' }), ja, message);
  }
  for (const { when } of ON_A_PAGE) assert.ok(OF_THE_BROWSER.some(([message]) => when.test(message)), `no error here for ${when}`);
  assert.equal(nextStep('Something new'), undefined, 'in a chat, the AI has the error itself');
  assert.equal(nextStep(OF_THE_BROWSER[0][0]), undefined, 'the report was stopped, and not the adapter (STOPPED)');
});

test('on a page no next step speaks of what only we know, and each is short', () => {
  const steps = [...ERRORS, ...OF_THE_BROWSER.map(([error]) => error)].flatMap(message => ['serial:browser@38400', 'ble:browser'].map(connection => [message, ...LANGUAGES.map(lang => nextStep(message, connection, { lang, where: 'page' }))]));
  // Those of the check, too: is it the adapter or the car?
  for (const [message, en, ja] of [...steps, ...Object.entries({ ...VERDICTS, COPY_OF_THE_CHIP }).map(([name, text]) => [name, text.en, text.ja])]) {
    assert.doesNotMatch(en, /\b(?:Claude|AI|MCP|obd2-mcp|tools?|servers?|terminals?|ports?|commands?|ELM327|modules?|docs)\b/i, message);
    assert.doesNotMatch(ja, /Claude|AI|MCP|obd2-mcp|ツール|サーバー|ターミナル|(?<![レサ])ポート|コマンド|ELM327|docs/, message);
    assert.ok(en.length <= 330 && ja.length <= 190, `${en.length}, ${ja.length}: ${message}`);
  }
});

test('at a terminal, no next step speaks of a chat or its tools, in either language', () => {
  for (const message of ERRORS) for (const connection of ['serial:COM3@38400', 'ble:d2e2f3010203', 'tcp:192.168.0.10:35000']) for (const lang of LANGUAGES) {
    const step = nextStep(message, connection, { lang, where: 'terminal' }) ?? '';
    // The number of the car is not read there.
    if (!/VIN|0902/.test(message)) assert.doesNotMatch(step, /Claude|reconnect|find_adapter|list_serial_ports|read_dtcs|再接続/, `${lang}: ${message}`);
  }
  // A tool result has the text for a chat only.
  for (const message of ERRORS) for (const connection of ['', 'ble:d2e2f3010203']) {
    const hint = errorHint(message, connection);
    assert.equal(hint, nextStep(message, connection, { lang: 'en', where: 'chat' }));
    if (hint) assert.equal(atTerminal(hint), nextStep(message, connection, { where: 'terminal' }), message);
  }
});

test('Bluetooth LE: never "still paired", in both languages and all places', () => {
  for (const where of PLACES) for (const connection of ['ble:d2e2f3010203', 'ble:browser']) {
    assert.match(nextStep(TIMEOUT, connection, { where }), /Do not pair it/);
    assert.match(nextStep(TIMEOUT, connection, { where, lang: 'ja' }), /ペアリングしないでください/);
  }
  assert.match(nextStep(TIMEOUT, 'serial:COM5@38400', { lang: 'ja' }), /ペアリングされていて/);
});

test('without the package for Bluetooth LE, the Japanese step names the page in the browser, too', () => {
  const said = nextStep('Bluetooth LE needs the "@stoprocent/noble" package, which is not installed with obd2-mcp (it is an optional dependency you add yourself).', '', { lang: 'ja', where: 'terminal' });
  assert.match(said, /https:\/\/shoka-jp\.github\.io\/automotive-ai-skills\/tools\/obd2-reader\.ja\.html を、WindowsかmacOSのChromeかEdge、またはAndroidのChromeで開いてください/);
  assert.match(said, /iPhoneでは使えません.*アダプタはペアリングしないでください。本物のアダプタでは、まだだれも試していません。/);
});
