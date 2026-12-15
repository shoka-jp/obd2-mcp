import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { pickLanguage } from '../src/components/locale';
import { isPrivateIPv4, WIFI_PRESETS } from '../src/core/transport';

test('the app starts in Japanese only for a Japanese device language', () => {
  for (const locale of ['ja', 'ja-JP', 'ja_JP', 'JA-jp', 'ja-JP-u-ca-japanese']) assert.equal(pickLanguage(locale), 'ja');
  for (const locale of ['en-US', 'es-ES', 'jam', 'zh-Hant-TW', '', undefined, null, 42]) assert.equal(pickLanguage(locale), 'en');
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
