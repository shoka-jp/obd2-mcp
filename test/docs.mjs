// English and Japanese have to say the same (CONTRIBUTING.md). What both write alike shows whether they do: names in backticks
// and links, section by section and in the same order. And a link in Japanese text leads to Japanese text where there is one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const [ENGLISH, JAPANESE] = ['\n## English\n', '\n## 日本語\n'];
/** [Japanese file, English text, Japanese text]; the guides hold both languages. */
const PAGES = [
  ['README.ja.md', read('README.md'), read('README.ja.md')],
  ['docs/roadmap.ja.md', read('docs/roadmap.md'), read('docs/roadmap.ja.md')],
  ...['adapters', 'alternatives', 'compatibility', 'troubleshooting', 'used-car-check'].map(name => {
    const [english, japanese] = read(`docs/${name}.md`).split(JAPANESE);
    return [`docs/${name}.md`, english.split(ENGLISH)[1], japanese];
  }),
];
/** Each name once, without what differs by language: placeholders in <>, --lang ja, the heading of a link, the badges. */
const names = text => [...new Set([...text.matchAll(/`([^`\n]+)`|\]\(([^)\s#]+)/g)].map(([, code, link]) => (code ?? link)
  .replace(/<[^>]*>/g, '<>').replace(/ ?--lang ja/, '').replace('.ja.md', '.md').replace('-ja.svg', '-en.svg')))]
  .filter(name => name && !name.includes('shields.io')).sort();
const sections = text => text.split(/^(?=###? )/m);

for (const [file, english, japanese] of PAGES) {
  test(`${file}: the Japanese sections name the same things as the English ones, in the same order`, () => {
    const [en, ja] = [sections(english), sections(japanese)];
    en.forEach((section, i) => assert.deepEqual(names(ja[i] ?? ''), names(section), `${section.split('\n')[0]} / ${ja[i]?.split('\n')[0]}`));
    assert.equal(ja.length, en.length);
  });

  test(`${file}: no link in the Japanese text leads to the English half of a page`, () => {
    for (const [, target] of japanese.matchAll(/\]\((\.[^)\s#]+\.md)\)/g)) {
      assert.ok(!read(posix.join(posix.dirname(file), target)).includes(JAPANESE), `${target} needs #日本語`);
    }
  });
}
