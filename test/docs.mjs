// English and Japanese have to say the same (CONTRIBUTING.md). What both write alike shows whether they do: names in backticks,
// commands and links, section by section and in the same order. And a link in Japanese text leads to Japanese text where there is one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const [ENGLISH, JAPANESE] = ['\n## English\n', '\n## 日本語\n'];
/** [Japanese file, English text, Japanese text]; the guides hold both languages. */
const PAGES = [
  ['README.ja.md', read('README.md'), read('README.ja.md')],
  ['docs/roadmap.ja.md', read('docs/roadmap.md'), read('docs/roadmap.ja.md')],
  ...['PRIVACY.md', 'plugin/README.md', ...['adapters', 'alternatives', 'browser', 'compatibility', 'first-real-car', 'shaken-check', 'troubleshooting', 'used-car-check'].map(guide => `docs/${guide}.md`)].map(name => {
    const [english, japanese] = read(name).split(JAPANESE);
    return [name, english.split(ENGLISH)[1], japanese];
  }),
];
/** A line of a code block counts as a name, too, without its comment. */
const inline = text => text.replace(/^( *)```\w*\n([^]*?)\n\1```$/gm, (_, indent, code) => code.split('\n').map(line => `\`${line.split(/ (?:#|\/\/)/)[0].trim()}\``).join('\n'));
/** Each name once, without what differs by language: placeholders in <>, --lang ja, the heading of a link, the badges. */
const names = text => [...new Set([...inline(text).matchAll(/`([^`\n]+)`|\]\(([^)\s#]+)/g)].map(([, code, link]) => (code ?? link)
  .replace(/<[^>]*>/g, '<>').replace(/ ?--lang ja/, '').replace(/\.ja\.(?=md$|html$)/, '.').replace('-ja.svg', '-en.svg')))]
  .filter(name => name && !name.startsWith('https://img.shields.io/')).sort();
const sections = text => text.split(/^(?=###? )/m);
const only = (some, others) => some.filter(name => !others.includes(name)).join(', ') || 'nothing';

for (const [file, english, japanese] of PAGES) {
  test(`${file}: the Japanese sections name the same things as the English ones, in the same order`, () => {
    const [en, ja] = [sections(english), sections(japanese)];
    en.forEach((section, i) => {
      const [here, there] = [names(ja[i] ?? ''), names(section)];
      assert.deepEqual(here, there, `${section.split('\n')[0]} / ${ja[i]?.split('\n')[0]}: only in English: ${only(there, here)}; only in Japanese: ${only(here, there)}`);
    });
    assert.equal(ja.length, en.length);
  });

  test(`${file}: no link in the Japanese text leads to English text that there is in Japanese, too`, () => {
    // Except the choice of languages at the top.
    for (const [, target, heading = ''] of japanese.replace(/^\[English\].*$/m, '').matchAll(/\]\((?!https?:)([^)\s#]+\.md)(#[^)\s]*)?\)/g)) {
      const page = posix.join(posix.dirname(file), target);
      if (read(page).includes(JAPANESE)) assert.match(heading, /[^\x00-\x7f]/, `${target}${heading} needs a Japanese heading, for example #日本語`);
      const own = page.replace(/(\.ja)?\.md$/, '.ja.md');
      assert.ok(page === own || !existsSync(new URL(`../${own}`, import.meta.url)), `${target} is English: link to ${own}`);
    }
  });
}

test('every address of a release names the version of this package', () => {
  const { version } = JSON.parse(read('package.json'));
  const pages = readdirSync(new URL('../docs/', import.meta.url)).filter(name => name.endsWith('.md')).map(name => `docs/${name}`);
  for (const page of ['README.md', 'README.ja.md', ...pages]) {
    for (const [address, ...found] of read(page).matchAll(/\/releases\/(?:download|tag)\/v(\d[\d.]*\d)|obd2-mcp-(\d[\d.]*\d)\.(?:tgz|mcpb)/g)) {
      assert.equal(found.find(Boolean), version, `${page}: ${address}`);
    }
  }
});

test('both READMEs tell the kinds of adapters apart, and name the way for one with Bluetooth LE only', () => {
  const line = file => read(file).split('\n').find(text => /^- \*\*(?:An ELM327 adapter|ELM327アダプタ)/.test(text));
  for (const [file, page, kinds, limits] of [
    ['README.md', 'obd2-reader.html', ['fits the computer: USB', 'network of its own: WiFi, which the page cannot use', '“2.0”, “2.1” or “3.0” is classic Bluetooth, even if pairing asks for no number', 'only “BLE”, “4.0” or “iPhone” is usually Bluetooth LE'], ['Windows or macOS', 'without pairing the adapter', 'not on an iPhone', 'nobody has tried it with a real adapter yet']],
    ['README.ja.md', 'obd2-reader.ja.html', ['ケーブルがあれば、USB', '自分でWiFiの電波を出すなら、WiFi（ページでは使えません）', '「2.0」「2.1」「3.0」とあれば、クラシックBluetooth（ペアリングで番号を聞かれないものもあります）', '「BLE」「4.0」「iPhone」だけなら、多くはBluetooth LE'], ['WindowsかmacOS', 'ペアリングせずに', 'iPhoneでは使えません', '本物のアダプタでは、まだだれも試していません']],
  ]) {
    const text = line(file), at = kinds.map(kind => text.indexOf(kind));
    assert.ok(at.every((place, i) => place > (at[i - 1] ?? 0)), `${file}: ${at}`);
    for (const said of [`https://shoka-jp.github.io/automotive-ai-skills/tools/${page}`, ...limits]) assert.ok(text.includes(said), `${file}: ${said}`);
  }
});

test('the title of each picture with the three steps is the heading that people see', () => {
  for (const lang of ['en', 'ja']) {
    const picture = read(`docs/images/get-started-${lang}.svg`), [, title] = /<title[^>]*>([^<]+)</.exec(picture), [, heading] = /<text[^>]*>([^<]+)</.exec(picture);
    assert.equal(title, heading, lang);
  }
});
