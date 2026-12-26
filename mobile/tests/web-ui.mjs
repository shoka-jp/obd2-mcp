// End-to-end test of the browser preview. The native adapter path is tested
// separately with a fake socket; this preview can never connect to a car.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve('dist');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, path === '/' ? 'index.html' : '.' + path);
    if (!file.startsWith(root + sep)) throw new Error('Invalid path');
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
    res.end(content);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
  args: ['--no-sandbox'] });
// True when a value of a result row starts on the same line as its label.
const besideLabel = value => value.evaluate(node => {
  const label = node.previousElementSibling.getBoundingClientRect(), own = node.getBoundingClientRect();
  return Math.abs(label.top - own.top) <= 2 && label.right <= own.left + 1;
});
// Text that is cut off, runs off the screen or out of its button, or sits in a column too narrow to read.
const layoutProblems = page => page.evaluate(() => {
  const problems = [];
  const short = node => (node.textContent ?? '').slice(0, 24);
  if (document.documentElement.scrollWidth > innerWidth) problems.push('the page is wider than the screen');
  for (const node of document.querySelectorAll('div[dir="auto"]')) {
    const box = node.getBoundingClientRect();
    if (!box.width) continue;
    if (node.clientWidth && node.scrollWidth > node.clientWidth + 1) problems.push(`cut off: ${short(node)}`);
    if (box.left < -1 || box.right > innerWidth + 1) problems.push(`off the screen: ${short(node)}`);
    if ((node.textContent ?? '').length > 8 && box.width < innerWidth * 0.4) problems.push(`narrow column: ${short(node)}`);
    // A short label squeezed until it breaks after every character, such as a badge beside a long heading.
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
    const letters = (node.textContent ?? '').trim().length;
    if (letters >= 2 && lines >= letters) problems.push(`one character per line: ${short(node)}`);
    const button = node.closest('[role="button"]');
    if (button) {
      const outer = button.getBoundingClientRect();
      if (box.left < outer.left - 1 || box.right > outer.right + 1 || box.top < outer.top - 1 || box.bottom > outer.bottom + 1) problems.push(`outside its button: ${short(node)}`);
    }
  }
  return problems;
});
try {
  await mkdir('browser-artifacts', { recursive: true });
  for (const [name, width, height] of [['iphone', 390, 844], ['android', 360, 800]]) {
    const context = await browser.newContext({ viewport: { width, height }, locale: 'ja-JP', permissions: ['clipboard-read', 'clipboard-write'] });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base, { waitUntil: 'networkidle' });
      await page.getByTestId('try-demo').waitFor();
      assert.equal(await page.getByText('まずは、車なしで体験').count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `browser-artifacts/${name}-home.png`, fullPage: true });
      const requests = [];
      page.on('request', request => requests.push(request.url()));
      await page.getByTestId('try-demo').click();
      await page.getByText('読み取り結果').waitFor();
      assert((await page.getByText('P0420', { exact: true }).count()) >= 1);
      assert.equal(await page.getByText('【サンプル・実車の記録ではありません】').count(), 1);
      assert.equal(await page.getByText('7 / 8', { exact: true }).count(), 1);
      assert.equal(await besideLabel(page.getByText('7 / 8', { exact: true })), true, 'at the usual text size a value stands beside its label');
      assert.equal(await page.getByText('規格で決められたコード（どのメーカーでも同じ意味）', { exact: true }).count(), 1);
      assert.equal(await page.getByText('06  /  SINCE CLEARED', { exact: true }).count(), 1);
      assert.equal(await page.getByTestId('comparison').count(), 0, 'The first reading has nothing to compare with');
      assert.equal(await page.getByText('蒸発ガス系', { exact: true }).count(), 1);
      assert.equal(await page.getByText('消去しても残るコード', { exact: true }).count(), 1);
      assert.equal(await page.getByText('350 km', { exact: true }).count(), 1);
      // The current-values card starts with the main rows; the others are shown when asked for.
      for (const value of ['0 km/h', '+0.8 %', '+3.1 %', '14.1 V']) {
        assert.equal(await page.getByText(value, { exact: true }).count(), 1, `main current value ${value}`);
      }
      const liveToggle = page.getByTestId('toggle-live');
      assert.equal(await liveToggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await liveToggle.textContent(), 'ほかの値も表示 (10)');
      for (const hidden of ['エンジン負荷', 'スロットル開度', '吸気管の圧力', '吸入空気量', '点火時期（進角）', '吸気温度', '外気温', 'エンジン油温', '燃料残量', 'エンジン始動からの時間']) {
        assert.equal(await page.getByTestId('live-values').getByText(hidden, { exact: true }).count(), 0, `${hidden} is not shown until asked for`);
      }
      // The values recorded with the code are a separate card and are always shown.
      const frozen = page.getByTestId('freeze-frame');
      for (const [label, value] of [['エンジン回転数', '2,210 rpm'], ['冷却水温', '88 °C'], ['車速', '62 km/h'], ['エンジン負荷', '45.1 %'],
        ['吸気温度', '34 °C'], ['燃料補正（短期）', '+2.3 %'], ['燃料補正（長期）', '+4.7 %']]) {
        assert.equal(await frozen.getByText(label, { exact: true }).count(), 1, `recorded ${label}`);
        assert.equal(await frozen.getByText(value, { exact: true }).count(), 1, `recorded value ${value}`);
      }
      assert.equal(await frozen.getByText(/今の値ではありません/).count(), 1);
      await page.screenshot({ path: `browser-artifacts/${name}-result-main-values.png`, fullPage: true });
      await liveToggle.click();
      assert.equal(await liveToggle.getAttribute('aria-expanded'), 'true');
      assert.equal(await liveToggle.textContent(), '主な値だけ表示');
      for (const value of ['0 km/h', '25.1 %', '14.9 %', '35 kPa', '3.20 g/s', '12.0 度', '30 °C', '18 °C', '85 °C', '+0.8 %', '+3.1 %', '14.1 V', '62.0 %', '6 分 6 秒']) {
        assert.equal(await page.getByText(value, { exact: true }).count(), 1, `current value ${value}`);
      }
      await liveToggle.click();
      assert.equal(await page.getByTestId('live-values').getByText('エンジン負荷', { exact: true }).count(), 0, 'the other values can be put away again');
      assert.equal(await page.getByText('14.1 V', { exact: true }).count(), 1);
      assert.equal(await page.getByText(/数値だけでは故障かどうかは分かりません/).count(), 1);
      assert.equal(await page.getByText('この車にはない項目です').count(), 0, 'The sample car offers every history reading');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `browser-artifacts/${name}-result.png`, fullPage: true });
      await page.getByTestId('share-note').click();
      await page.getByText('相談メモをコピーしました。').waitFor();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      // The workshop note carries every value, also while the screen shows the main ones only.
      assert(copied.includes('サンプル') && copied.includes('P0420') && copied.includes('2,210 rpm') && copied.includes('燃料補正（長期） +3.1 %') && copied.includes('制御装置の電圧 14.1 V'));
      assert(copied.includes('エンジン負荷 25.1 %') && copied.includes('スロットル開度 14.9 %') && copied.includes('外気温 18 °C') && copied.includes('燃料残量 62.0 %'));
      assert(copied.includes('エンジン油温 85 °C') && copied.includes('エンジン始動からの時間 6 分 6 秒'));
      assert(copied.includes('吸気管の圧力 35 kPa') && copied.includes('吸入空気量 3.20 g/s') && copied.includes('点火時期（進角） 12.0 度'));
      assert(copied.includes('冷却水温 88 °C, 車速 62 km/h, エンジン負荷 45.1 %'), 'the note carries the recorded speed and load');
      assert(copied.includes('コードの種類: P0420 = パワートレイン'));
      assert(copied.includes('完了した項目 7 / 8') && copied.includes('蒸発ガス系') && copied.includes('暖機の回数 18 回'));
      assert(!copied.includes('1HGFC2F59GA000042'));
      assert.deepEqual(requests, [], 'Sample reading and copying must not send network requests');
      await page.getByRole('button', { name: '別の方法を選ぶ' }).click();
      await page.getByTestId('try-demo-cleared').click();
      await page.getByText('読み取り結果').waitFor();
      assert.equal(await page.getByText('消灯', { exact: true }).count(), 1);
      assert.equal(await page.getByText('記録なし', { exact: true }).count(), 1);
      assert.equal(await page.getByText('5 / 8', { exact: true }).count(), 1);
      assert.equal(await page.getByText(/^触媒\s+蒸発ガス系\s+O2センサー$/).count(), 1);
      assert.equal(await page.getByText('12 km', { exact: true }).count(), 1);
      assert.equal(await page.getByText('0.0 %', { exact: true }).count(), 1, 'the learned fuel trim is back at zero after the clear');
      assert.equal(await page.getByText('【サンプル・実車の記録ではありません】').count(), 1);
      assert.equal(await page.getByText(/見に行く直前にコードが消された中古車を想定/).count(), 1);
      const comparison = page.getByTestId('comparison');
      assert.equal(await comparison.getByText('警告灯が消灯に変わりました。').count(), 1);
      assert.equal(await comparison.getByText('保存されたコードからなくなったもの：P0420').count(), 1);
      assert.equal(await comparison.getByText('未完了に戻った自己診断：触媒、O2センサー').count(), 1);
      assert.equal(await comparison.getByText(/あいだにコードが消されたと考えられる変化です/).count(), 1);
      assert.equal(await page.getByText('01  /  COMPARED', { exact: true }).count(), 1);
      assert.equal(await page.getByTestId('buyer-questions').count(), 0, 'Used-car questions appear only when asked for');
      await page.getByTestId('toggle-buyer').click();
      const buyer = page.getByTestId('buyer-questions');
      assert.equal(await buyer.getByText(/売り手の了承を得てから/).count(), 1);
      assert.equal(await buyer.getByText(/コードをいつ、なぜ消したか/).count(), 1);
      assert.equal(await buyer.getByText(/購入前点検を専門家に依頼してください/).count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByTestId('share-note').click();
      await page.getByText('相談メモをコピーしました。').waitFor();
      const buyerNote = await page.evaluate(() => navigator.clipboard.readText());
      assert(buyerNote.includes('中古車を見るときに聞くこと:') && buyerNote.includes('前回の読み取りとの違い'));
      await page.getByTestId('toggle-buyer').click();
      assert.equal(await page.getByTestId('buyer-questions').count(), 0);
      await page.getByTestId('try-demo-after-drive').click();
      await page.getByText(/試乗のあとにもう一度読み取った想定/).waitFor();
      const afterDrive = page.getByTestId('comparison');
      assert.equal(await afterDrive.getByText('保留中のコードに新しく出たもの：P0420').count(), 1);
      assert.equal(await afterDrive.getByText('完了に変わった自己診断：O2センサー').count(), 1);
      assert.equal(await afterDrive.getByText(/あいだにコードが消されたと考えられる変化です/).count(), 0);
      assert.equal(await page.getByTestId('try-demo-after-drive').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `browser-artifacts/${name}-result-after-drive.png`, fullPage: true });
      assert.deepEqual(requests, [], 'The third sample must not send network requests either');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `browser-artifacts/${name}-result-cleared.png`, fullPage: true });
      assert.deepEqual(requests, [], 'The second sample must not send network requests either');
      await page.getByRole('button', { name: '別の方法を選ぶ' }).click();
      await page.getByTestId('prepare-device').click();
      assert.equal(await page.getByText('従来型Bluetoothには未対応です。').count(), 1);
      await page.screenshot({ path: `browser-artifacts/${name}-connection.png`, fullPage: true });
      await page.getByTestId('choose-ble').click();
      assert.equal(await page.getByTestId('scan-ble').getAttribute('aria-disabled'), 'true');
      assert.equal(await page.getByText('見つけた機器の情報は端末内でのみ使用し、保存・送信しません。').count(), 1);
      await page.screenshot({ path: `browser-artifacts/${name}-bluetooth.png`, fullPage: true });
      await page.getByRole('button', { name: '戻る' }).click();
      await page.getByTestId('choose-wifi').click();
      assert.equal(await page.getByText('診断機の説明書にあるIPアドレスとポート番号を入力します。下の数値は一例です。').count(), 1);
      assert.equal(await page.getByTestId('connect-device').getAttribute('aria-disabled'), 'true');
      assert.equal(await page.getByTestId('adapter-host').inputValue(), '192.168.0.10');
      await page.getByTestId('preset-23').click();
      assert.equal(await page.getByTestId('adapter-host').inputValue(), '192.168.0.74');
      assert.equal(await page.getByTestId('adapter-port').inputValue(), '23');
      await page.getByTestId('preset-35000').click();
      assert.equal(await page.getByTestId('adapter-port').inputValue(), '35000');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `browser-artifacts/${name}-wifi.png`, fullPage: true });
      assert.equal(await page.getByText('このブラウザー版はサンプル専用です。実車接続にはスマホアプリの開発ビルドが必要です。').count(), 1);
      await page.getByRole('button', { name: '戻る' }).click();
      await page.getByRole('button', { name: '戻る' }).click();
      await page.getByRole('button', { name: 'Switch to English' }).click();
      assert.equal(await page.getByText('Try it without a car').count(), 1);
      await page.getByTestId('prepare-device').click();
      assert.equal(await page.getByText('Classic Bluetooth is not supported.').count(), 1);
      await page.getByRole('button', { name: 'Back' }).click();
      await page.getByTestId('try-demo').click();
      await page.getByText('Your results').waitFor();
      assert.equal(await page.getByText('[SAMPLE — NOT A REAL VEHICLE RECORD]').count(), 1);
      assert.equal(await page.getByTestId('toggle-live').textContent(), 'Show the other values (10)');
      await page.getByTestId('toggle-live').click();
      assert.equal(await page.getByTestId('toggle-live').textContent(), 'Show the main values only');
      for (const value of ['35 kPa', '3.20 g/s', '12.0 °']) {
        assert.equal(await page.getByTestId('live-values').getByText(value, { exact: true }).count(), 1, `current value ${value}`);
      }
      assert.equal(await page.getByText('Evaporative system', { exact: true }).count(), 1);
      assert.equal(await page.getByText('Area: auxiliary emission controls', { exact: true }).count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      // Units: the device is not set to the United States, so the reading starts in km and °C.
      assert.equal(await page.getByText('350 km', { exact: true }).count(), 1);
      await page.getByTestId('toggle-units').click();
      for (const value of ['0 mph', '38.5 mph', '217.5 mi', '79.5 mi']) {
        assert.equal(await page.getByText(value, { exact: true }).count(), 1, `converted value ${value}`);
      }
      assert((await page.getByText('86 °F', { exact: true }).count()) >= 1, 'intake air temperature in °F');
      assert.equal(await page.getByText(/\d (km|km\/h|°C)$/).count(), 0, 'no metric value is left on the screen');
      assert.equal(await page.getByText('2,210 rpm', { exact: true }).count(), 1, 'engine speed is not converted');
      assert.equal(await page.getByText('+3.1 %', { exact: true }).count(), 1, 'fuel trim is not converted');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByTestId('share-note').click();
      await page.getByText('Workshop note copied.').waitFor();
      const milesNote = await page.evaluate(() => navigator.clipboard.readText());
      assert(milesNote.includes('Distance driven 217.5 mi') && milesNote.includes('Vehicle speed 0 mph') && !/\d (km|°C)\b/.test(milesNote));
      await page.screenshot({ path: `browser-artifacts/${name}-result-en-miles.png`, fullPage: true });
      await page.getByTestId('toggle-units').click();
      assert.equal(await page.getByText('350 km', { exact: true }).count(), 1);
      assert.equal(await page.getByText('217.5 mi', { exact: true }).count(), 0);
      await page.screenshot({ path: `browser-artifacts/${name}-result-en.png`, fullPage: true });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
    console.log(`${name}: sample, privacy, connection limits and language switching passed`);
  }
  // A device set to Spanish starts in Spanish, and the whole sample reads in Spanish at phone width.
  const spanish = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'es-ES', permissions: ['clipboard-read', 'clipboard-write'] });
  try {
    const page = await spanish.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.getByTestId('try-demo').waitFor();
    assert.equal(await page.getByText('Pruébalo sin coche').count(), 1);
    assert.equal(await page.getByText('Esta app no pide el VIN ni borra códigos. Los resultados no se envían hasta que eliges compartirlos.').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: 'browser-artifacts/android-home-es.png', fullPage: true });
    await page.getByTestId('try-demo').click();
    await page.getByText('Tus resultados').waitFor();
    assert.equal(await page.getByText('[EJEMPLO — NO ES UN REGISTRO DE UN VEHÍCULO REAL]').count(), 1);
    assert.equal(await page.getByText('Sistema evaporativo (EVAP)', { exact: true }).count(), 1);
    assert.equal(await page.getByText('Área: controles auxiliares de emisiones', { exact: true }).count(), 1);
    assert.equal(await page.getByText('350 km', { exact: true }).count(), 1);
    assert.equal(await page.getByText(/El número por sí solo no dice si algo va mal/).count(), 1);
    assert.equal(await page.getByTestId('toggle-live').textContent(), 'Mostrar los demás valores (10)');
    assert.equal(await page.getByTestId('live-values').getByText('Carga del motor', { exact: false }).count(), 0);
    assert.equal(await page.getByTestId('freeze-frame').getByText('62 km/h', { exact: true }).count(), 1);
    assert.equal(await page.getByTestId('freeze-frame').getByText(/no indica una avería/).count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByTestId('share-note').click();
    await page.getByText('Nota para el taller copiada.').waitFor();
    const note = await page.evaluate(() => navigator.clipboard.readText());
    assert(note.includes('[EJEMPLO — NO ES UN REGISTRO DE UN VEHÍCULO REAL]') && note.includes('P0420') && note.includes('no determinen la pieza averiada solo por el código'));
    await page.screenshot({ path: 'browser-artifacts/android-result-es.png', fullPage: true });
    // The switch goes on to Japanese, then English, then back to Spanish.
    await page.getByRole('button', { name: '日本語に切り替える' }).click();
    assert.equal(await page.getByText('読み取り結果').count(), 1);
    await page.getByRole('button', { name: 'Switch to English' }).click();
    assert.equal(await page.getByText('Your results').count(), 1);
    await page.getByRole('button', { name: 'Cambiar a español' }).click();
    assert.equal(await page.getByText('Tus resultados').count(), 1);
    assert.deepEqual(errors, []);
  } finally { await spanish.close(); }
  // Colours follow the light or dark setting of the device; the text and the sample stay the same.
  const background = page => page.getByTestId('screen').evaluate(node => getComputedStyle(node).backgroundColor);
  const colorOf = locator => locator.evaluate(node => getComputedStyle(node).color);
  for (const [scheme, screen, text] of [['light', 'rgb(244, 246, 243)', 'rgb(25, 59, 66)'], ['dark', 'rgb(13, 26, 28)', 'rgb(230, 241, 238)']]) {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'ja-JP', colorScheme: scheme });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base, { waitUntil: 'networkidle' });
      await page.getByTestId('try-demo').waitFor();
      assert.equal(await background(page), screen, `${scheme} screen background`);
      await page.screenshot({ path: `browser-artifacts/android-home-${scheme}.png`, fullPage: true });
      await page.getByTestId('try-demo').click();
      await page.getByText('読み取り結果').waitFor();
      assert.equal(await colorOf(page.getByText('読み取り結果')), text, `${scheme} title colour`);
      assert.equal(await page.getByText('【サンプル・実車の記録ではありません】').count(), 1);
      assert((await page.getByText('P0420', { exact: true }).count()) >= 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `browser-artifacts/android-result-${scheme}.png`, fullPage: true });
      if (scheme === 'dark') {
        // Changing the device setting while the app is open changes the colours without losing the reading.
        await page.emulateMedia({ colorScheme: 'light' });
        await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-testid="screen"]')).backgroundColor === 'rgb(244, 246, 243)');
        assert.equal(await page.getByText('読み取り結果').count(), 1);
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  console.log('light and dark device settings passed');
  // Larger text set on the device. A browser does not enlarge the fixed sizes of the preview, so the
  // preview is opened with ?textScale=2, which gives the layout of a phone at that setting.
  const largeText = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'ja-JP' });
  try {
    const page = await largeText.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/?textScale=2`, { waitUntil: 'networkidle' });
    await page.getByTestId('try-demo').waitFor();
    assert.equal(await page.getByText('まずは、車なしで体験').evaluate(node => getComputedStyle(node).fontSize), '40px', 'the preview text is twice the usual size');
    assert.deepEqual(await layoutProblems(page), [], 'home at twice the text size');
    await page.screenshot({ path: 'browser-artifacts/android-home-large-text.png', fullPage: true });
    await page.getByTestId('prepare-device').click();
    await page.getByTestId('choose-wifi').click();
    assert.deepEqual(await layoutProblems(page), [], 'Wi-Fi setup at twice the text size');
    await page.getByRole('button', { name: '戻る' }).click();
    await page.getByRole('button', { name: '戻る' }).click();
    await page.getByTestId('try-demo-cleared').click();
    await page.getByText('読み取り結果').waitFor();
    await page.getByRole('button', { name: '別の方法を選ぶ' }).click();
    await page.getByTestId('try-demo').click();
    await page.getByText('読み取り結果').waitFor();
    await page.getByTestId('toggle-buyer').click();
    // Every card is on the screen now: the comparison, the codes, the values and the used-car questions.
    assert.equal(await page.getByTestId('comparison').count(), 1);
    assert.equal(await page.getByTestId('buyer-questions').count(), 1);
    assert.deepEqual(await layoutProblems(page), [], 'result with the main values only at twice the text size');
    await page.getByTestId('toggle-live').click();
    assert.equal(await page.getByText('エンジン始動からの時間', { exact: true }).count(), 1);
    for (const [language, title, hint] of [['ja', '読み取り結果', null], ['en', 'Your results', 'Switch to English'], ['es', 'Tus resultados', 'Cambiar a español']]) {
      if (hint) await page.getByRole('button', { name: hint }).click();
      await page.getByText(title).waitFor();
      const value = page.getByText('7 / 8', { exact: true });
      assert.equal(await besideLabel(value), false, `${language}: with larger text a value does not stand beside its label`);
      assert.equal(await value.evaluate(node => {
        const label = node.previousElementSibling.getBoundingClientRect(), own = node.getBoundingClientRect();
        return label.bottom <= own.top + 1 && Math.abs(label.left - own.left) <= 1;
      }), true, `${language}: the value is under its label`);
      assert.deepEqual(await layoutProblems(page), [], `${language}: result at twice the text size`);
      assert.equal(await page.getByText('P0420', { exact: true }).count() >= 1, true);
      await page.screenshot({ path: `browser-artifacts/android-result-large-text-${language}.png`, fullPage: true });
    }
    assert.deepEqual(errors, []);
  } finally { await largeText.close(); }
  // A scale outside 1 to 3 is ignored.
  const ignored = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'ja-JP' });
  try {
    const page = await ignored.newPage();
    await page.goto(`${base}/?textScale=40`, { waitUntil: 'networkidle' });
    await page.getByTestId('try-demo').waitFor();
    assert.equal(await page.getByText('まずは、車なしで体験').evaluate(node => getComputedStyle(node).fontSize), '20px');
  } finally { await ignored.close(); }
  console.log('larger text: values go under their labels and nothing is cut off or off the screen');
  // A device set to any other language starts in English.
  const other = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'fr-FR' });
  try {
    const page = await other.newPage();
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.getByTestId('try-demo').waitFor();
    assert.equal(await page.getByText('Try it without a car').count(), 1);
  } finally { await other.close(); }
  console.log('start language follows the device language; Spanish sample and language switch passed');
} finally {
  await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
