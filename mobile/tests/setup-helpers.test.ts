import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { LANGUAGES, languageSwitch, nextLanguage, pickLanguage } from '../src/components/locale';
import { isPrivateIPv4, WIFI_PRESETS } from '../src/core/transport';

test('the app starts in Japanese or Spanish only for a device set to that language', () => {
  for (const locale of ['ja', 'ja-JP', 'ja_JP', 'JA-jp', 'ja-JP-u-ca-japanese']) assert.equal(pickLanguage(locale), 'ja');
  for (const locale of ['es', 'es-ES', 'es_MX', 'ES-us', 'es-419']) assert.equal(pickLanguage(locale), 'es');
  for (const locale of ['en-US', 'jam', 'est', 'eu-ES', 'zh-Hant-TW', '', undefined, null, 42]) assert.equal(pickLanguage(locale), 'en');
});

test('the language switch reaches every language and names the next one in that language', () => {
  const seen = new Set<string>();
  let language = LANGUAGES[0];
  for (let i = 0; i < LANGUAGES.length; i++) { seen.add(language); language = nextLanguage(language); }
  assert.equal(seen.size, LANGUAGES.length);
  assert.equal(language, LANGUAGES[0]);
  assert.deepEqual([nextLanguage('ja'), nextLanguage('en'), nextLanguage('es')], ['en', 'es', 'ja']);
  assert.equal(languageSwitch.es.hint, 'Cambiar a español');
  assert.equal(languageSwitch.en.hint, 'Switch to English');
  assert.equal(languageSwitch.ja.hint, '日本語に切り替える');
});

test('the Wi-Fi presets are the factory addresses the server tries, and all are private addresses', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const server = await readFile(resolve(here, '../../src/discover.ts'), 'utf8');
  assert(WIFI_PRESETS.length >= 2);
  for (const { host, port } of WIFI_PRESETS) {
    assert(isPrivateIPv4(host));
    assert(server.includes(`{ host: "${host}", port: ${port} }`), `${host}:${port} is not in the server's WIFI_ADDRESSES`);
  }
});
