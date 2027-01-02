# Reading a car from a page in a browser / ブラウザーのページから車を読む

[English](#english) · [日本語](#日本語)

## English

**For developers.** The code that reads a car also runs in a page, without a server, Node.js or an AI. The adapter is reached with [Web Serial](https://developer.mozilla.org/docs/Web/API/Web_Serial_API) or [Web Bluetooth](https://developer.mozilla.org/docs/Web/API/Web_Bluetooth_API), and the report is the same as that of `format_diagnostic_report`. **Tried with simulated cars and made-up adapters only, not with a real one.**

### What a page can do with it

- **Only read.** `dist/browser.js` offers the diagnostic report and a check of the adapter, and nothing else. It does not ask for the VIN or chassis number and does not clear codes. A test watches every request.
- **Send nothing.** The code asks no server. What becomes of the report is up to your page, so tell its readers.
- **Where:** in browsers with these interfaces, for example Chrome and Edge on a computer. Chrome on Android has Web Bluetooth, and since version 138 it reaches paired Bluetooth adapters with Web Serial, too. Safari has neither, nor have Chrome and the other usual browsers on an iPhone. The pages linked above list the others. In your page, look for `navigator.serial` and `navigator.bluetooth`, not for the name of a browser. It needs `https:` or `localhost`.

### Example

The files in `dist` are plain modules without dependencies. They are in the package of a release, or there after `npm run build`. Serve the folder, or bundle `dist/browser.js`. The browser opens its dialog only after a tap or click.

```js
import { bleRequest, nextStep, probeSerial, readCar, renderReport, WebBluetoothTransport, WebSerialTransport } from "./dist/browser.js";

const slow = () => show("Still connecting"); // after 5 seconds; it gives up after 20
const stop = new AbortController(); // for a "Stop" button

async function serialAdapter() { // USB, or classic Bluetooth after pairing
  const port = await navigator.serial.requestPort();
  const found = await probeSerial(port, { stillConnecting: slow, signal: stop.signal });
  if ("problem" in found) throw new Error(found.detail);
  return new WebSerialTransport(port, found.baudRate, slow);
}

async function bluetoothLeAdapter() { // do not pair it before
  return new WebBluetoothTransport(await navigator.bluetooth.requestDevice(bleRequest()), slow);
}

async function read(adapter) {
  let transport;
  try {
    transport = await adapter();
    const { report, problem } = await readCar(transport, {
      progress: (number, of) => show(`Part ${number} of ${of}`),
      signal: stop.signal,
    });
    if (problem) throw new Error(problem.error);
    show(renderReport(report, "en")); // "ja" for Japanese
  } catch (error) { // the browser's own errors end here, too
    show(nextStep(error.message, transport?.describe(), { lang: "en", where: "page" }));
  }
}

await read(serialAdapter);
```

`show` is your function. Put what it gets into the page as text, never as HTML: a part of it comes from the adapter.

### Good to know

- `readCar` closes the connection and gives either `report` or `problem`. If the adapter drops out in the middle, there is a report of what was read, and its first line says how much is missing.
- `nextStep` says for every error what the owner can do next, in English or Japanese and without technical words. It also knows the browser's own errors, such as a dialog that was closed, an adapter that another app is using, or Bluetooth that is off.
- For words of your own there are codes, so do not compare the English texts. `problem.reason` is `no_adapter` (it could not be opened, or did not answer), `lost` (the connection broke), `silent` (the adapter answers, the car does not), `stopped` (by your `signal`) or `other`. In a report, each part whose text lacks something because the connection broke has `reason: "lost"` in its `data`.
- `partsOf(report)` says what became of each part, as the first line of the report counts them: `read`, `failed`, or `silent` when a car gave no answer to something that many cars do not have.
- It takes as long as the car needs: usually seconds, with an older car one or two minutes. Keep the screen on meanwhile.
- `new MockTransport("catalyst")` is a simulated car for trying, without an adapter. Call `readCar` with `mock: true` then, so that the report says so. It needs neither of the two interfaces, so it is there on an iPhone, too (going by the code, from Safari 15.4 on; not tried).
- Say below the report that the adapter has to come out before the car is driven.

### Two readings of one car

Before and after a repair, for example. Keep the first `report` (it is plain data, without the chassis number), read the car again later, and compare:

```js
import { compareReports, renderComparison } from "./dist/browser.js";

function compare(before, after, lang) {
  const { codes, driven, codes_cleared_between, different_car } = compareReports({ report: before }, { report: after });
  show(renderComparison(before, after, lang)); // "en" or "ja": both side by side, as Markdown
  return { codes, driven, codes_cleared_between, different_car };
}
```

- `codes` has one entry for each code of the first report, with its `state`:
  - `again`: it is there.
  - `open`: it is gone, but these readings cannot show whether the fault is, too. After a repair that is normal, because a workshop clears the codes. `why` has the reason: the car has not finished its own test of that part (`test`, with its name in `self_test`), it was not driven enough (`driving`), another code of the same kind is there (`same_kind`), it is about the soot in a particulate filter, which is low for some time after the work in any case (`soot`), or the self-tests were not read or the freeze frame of this code is still there (`unclear`). A code with `now: "permanent"` stays until the car itself has confirmed the repair.
  - `quiet`: the car has looked again, or was driven enough, and has not found it. `confirmed`: in addition, it has taken back its permanent code. Both are good signs, no proof.
  - `unknown`: a list was not read, or the control module that had the code was silent.
- `driven` has the distance and the warm-ups since the codes were cleared, or since the first reading when nothing shows a clearing (`since`), as far as the car counts them. `enough` means 15 warm-ups and 322 km, or 1,000 km when the car does not count its warm-ups, and `more_km` is what is still missing.
- `codes_cleared_between` is `true` when the car has begun to count anew, so somebody has cleared the codes in between. `false` means that its counters do not show that, and `null` that nobody can tell.
- `different_car` is there only if the two do not seem to be from the same car. A new engine control can look like that, too. Then the three above are missing, as they are when only one of the two is simulated, or when the first reading is not the older one.
- Before you tell anybody to drive on, look at the light and at the codes: some faults nobody feels.
- Whoever has no first reading but knows the code, from a bill for example, can ask for it alone: `codesSince(["P0420"], after)`.

### Is it the adapter or the car?

When a reading fails, that is the owner's question. `checkCar` does the same as `obd2-mcp --check` and gives the result as data. With the example above:

```js
import { checkCar, Recording, renderCheck, verdictText } from "./dist/browser.js";

async function check(adapter) {
  let transport;
  try {
    transport = new Recording({ transport: await adapter() }); // or without Recording
    const result = await checkCar({ transport }, {
      progress: (number, of) => show(`Step ${number} of ${of}`),
      signal: stop.signal,
    });
    transport.end();
    show(verdictText(result, "en")); // "ja" for Japanese
    show(renderCheck(result)); // a table for a report on GitHub
    show(transport.lines.join("\n")); // what was sent and received
  } catch (error) { // no adapter was chosen or found, or the check was stopped
    show(nextStep(error.message, transport?.describe(), { lang: "en", where: "page" }));
  }
}

await check(serialAdapter);
```

- `verdict(result)` is `no_adapter`, `adapter_lacks_commands`, `car_silent`, `partly` or `works`. `verdictText` says it to the owner, with what to do next: for a silent car the ignition first, then this adapter on another car, or a borrowed one on this car. A car that answers but refuses the usual questions, as some of the newest do, is `car_silent`, too, but has a sentence of its own. So has a device that is no adapter: `no_adapter`, but the owner has to choose another one. A copy of the chip that works is `works`; that it is a copy stands behind it.
- Each of `result.steps` has its `name`, whether something was `read`, and an `error` if something went wrong. `nextStep` knows these errors, too.
- `checkCar` throws an error only when your `signal` has stopped it. But without an adapter, `requestPort` or `probeSerial` can end the example before that, so it needs the `catch`. The check takes longer than a report.
- Read one after the other, never two at the same time. A `Recording` and an `AbortController` are for one reading: after "Stop", make a new one.
- Nothing in the result, the table or the recording holds a port, an address or the number of the car. The table says how many trouble codes there are, not which; but where a step failed, it can quote the answer of the car, and then a code can be read from that. The recording holds the codes, sensor values, and names and software numbers of the control modules. Show the owner what you send, and say that a report on GitHub is public.
- A recording helps us most: we can play it back without the car (`node test/replay.mjs <file>`).

## 日本語

**開発者向けです。** 車を読むコードは、サーバーもNode.jsもAIも使わずに、Webページの中でも動きます。アダプタとは[Web Serial](https://developer.mozilla.org/docs/Web/API/Web_Serial_API)か[Web Bluetooth](https://developer.mozilla.org/docs/Web/API/Web_Bluetooth_API)でつながり、レポートは `format_diagnostic_report` と同じものです。**確かめたのは模擬の車と模擬のアダプタだけで、実物のアダプタでは未検証です。**

### ページでできること

- **読むだけです。** `dist/browser.js` にあるのは、診断レポートとアダプタの確認だけです。VINや車台番号は尋ねず、コードも消去しません。送るコマンドはすべてテストで確かめています。
- **どこにも送りません。** このコードはサーバーと通信しません。レポートをどう扱うかはページしだいなので、使う人に伝えてください。
- **使えるブラウザー：** この2つの機能があるブラウザーです。たとえばパソコンのChromeとEdgeです。AndroidのChromeはWeb Bluetoothが使え、バージョン138からは、ペアリング済みのBluetoothアダプタにもWeb Serialでつながります。Safariと、iPhoneのChromeなど一般的なブラウザーには、どちらもありません。ほかのブラウザーは、上のリンク先の表で確認できます。ページの中では、ブラウザーの名前ではなく、`navigator.serial` と `navigator.bluetooth` があるかで判断してください。ページは `https:` か `localhost` で開く必要があります。

### 例

`dist` のファイルは、ほかに何も要らないモジュールです。リリースのパッケージに入っていて、`npm run build` でも作れます。フォルダごと配信するか、`dist/browser.js` をバンドルしてください。ブラウザーは、タップやクリックのあとでしか選択画面を開きません。

```js
import { bleRequest, nextStep, probeSerial, readCar, renderReport, WebBluetoothTransport, WebSerialTransport } from "./dist/browser.js";

const slow = () => show("Still connecting"); // 5秒たったとき。20秒であきらめる
const stop = new AbortController(); // 「中止」ボタン用

async function serialAdapter() { // USB、またはペアリング済みのBluetooth（クラシック）
  const port = await navigator.serial.requestPort();
  const found = await probeSerial(port, { stillConnecting: slow, signal: stop.signal });
  if ("problem" in found) throw new Error(found.detail);
  return new WebSerialTransport(port, found.baudRate, slow);
}

async function bluetoothLeAdapter() { // 事前にペアリングしない
  return new WebBluetoothTransport(await navigator.bluetooth.requestDevice(bleRequest()), slow);
}

async function read(adapter) {
  let transport;
  try {
    transport = await adapter();
    const { report, problem } = await readCar(transport, {
      progress: (number, of) => show(`Part ${number} of ${of}`),
      signal: stop.signal,
    });
    if (problem) throw new Error(problem.error);
    show(renderReport(report, "en")); // 日本語は "ja"
  } catch (error) { // ブラウザー自身のエラーもここに来る
    show(nextStep(error.message, transport?.describe(), { lang: "en", where: "page" }));
  }
}

await read(serialAdapter);
```

`show` は自分で用意する関数です。受け取った文は、HTMLではなく必ず文字として表示してください。一部はアダプタから来た文だからです。

### 知っておくこと

- `readCar` は接続を閉じ、`report` か `problem` のどちらかを返します。途中でアダプタが切れたときは、そこまでに読めた分のレポートになり、最初の行に、どれだけ読めなかったかが書かれます。
- `nextStep` は、どのエラーにも、車の持ち主が次にできることを、専門用語を使わずに日本語か英語で返します。選択画面を閉じた、ほかのアプリがアダプタを使っている、Bluetoothがオフ、といったブラウザー自身のエラーも分かります。
- 自分の言葉で伝えたいときは、英語の文を比べずに、コードを使ってください。`problem.reason` は、`no_adapter`（アダプタを開けないか、応答がない）、`lost`（接続が切れた）、`silent`（アダプタは応答するが、車が答えない）、`stopped`（`signal` で中止した）、`other` のどれかです。レポートでは、接続が切れたせいで文章に何かが欠けている部分の `data` に、`reason: "lost"` が入ります。
- `partsOf(report)` は、各部分がどうなったかを、レポートの最初の行と同じ数え方で返します。`read`（読めた）、`failed`（読めなかった）、`silent`（多くの車が持たない項目で、答えがなかった）の3つです。
- 時間は車しだいです。多くは数秒、古い車では1〜2分かかります。その間は画面を消さないでください。
- `new MockTransport("catalyst")` は、アダプタなしで試すための模擬の車です。このときは `readCar` に `mock: true` を渡すと、レポートにもそう書かれます。2つの機能がなくても動くので、iPhoneでも使えます（コードを見るかぎり、Safari 15.4以降。未検証）。
- 走る前にアダプタを抜くよう、レポートの下で伝えてください。

### 1台の車の、2回の読み取り

たとえば、修理の前と後です。最初の `report` を取っておき（ただのデータで、車台番号は入っていません）、あとでもう一度読んで、比べます。

```js
import { compareReports, renderComparison } from "./dist/browser.js";

function compare(before, after, lang) {
  const { codes, driven, codes_cleared_between, different_car } = compareReports({ report: before }, { report: after });
  show(renderComparison(before, after, lang)); // "ja" か "en"。2回分を並べたMarkdown
  return { codes, driven, codes_cleared_between, different_car };
}
```

- `codes` には、最初のレポートにあったコードが1つずつ、`state` と一緒に入ります。
  - `again`：今もあります。
  - `open`：消えましたが、故障もなくなったかどうかは、この2回の読み取りからは分かりません。修理のあとは、工場がコードを消すので、ふつうのことです。理由は `why` にあります。車がその部分の検査をまだ終えていない（`test`。検査の名前は `self_test`）、まだ十分に走っていない（`driving`）、同じ種類の別のコードが出ている（`same_kind`）、フィルターのすすのコードで、作業のあとしばらくは、どのみち少ない（`soot`）、車が自分でする検査を読めなかったか、このコードのフリーズフレームがまだ残っている（`unclear`）のどれかです。`now: "permanent"` のコードは、車が自分で修理を確かめるまで残ります。
  - `quiet`：車が調べ直したか、十分に走りましたが、出ていません。`confirmed`：そのうえ、消去しても残るコードを、車自身が取り下げました。どちらもよい知らせですが、証明ではありません。
  - `unknown`：一覧を読めなかったか、コードを持っていた制御ユニットが答えませんでした。
- `driven` は、コードを消してからの走行距離と暖機回数です（車が数えている場合）。消した形跡がないときは、最初の読み取りからの分になります（`since`）。`enough` は、暖機15回と322 kmです（車が暖機を数えていなければ、1,000 km）。`more_km` は、そこまでの残りです。
- `codes_cleared_between` が `true` なら、車が数え直しているので、2回の読み取りの間にコードが消去されています。`false` は、車の数字に消した形跡がないという意味で、`null` は、分からないという意味です。
- `different_car` は、2つが同じ車のものではなさそうなときだけあります。エンジンのコンピューターを交換したときも、そう見えます。このとき、上の3つはありません。片方だけが模擬データのときや、最初の読み取りのほうが新しいときも、同じです。
- 走ってよいと伝える前に、警告灯とコードを見てください。だれも気づかない故障もあります。
- 最初の読み取りがなくても、請求書などでコードが分かっていれば、`codesSince(["P0420"], after)` で、そのコードだけを調べられます。

### アダプタのせいか、車のせいか

読めなかったとき、持ち主が知りたいのはこれです。`checkCar` は `obd2-mcp --check` と同じことを行い、結果をデータで返します。上の例に続けて：

```js
import { checkCar, Recording, renderCheck, verdictText } from "./dist/browser.js";

async function check(adapter) {
  let transport;
  try {
    transport = new Recording({ transport: await adapter() }); // 記録しないなら Recording は要らない
    const result = await checkCar({ transport }, {
      progress: (number, of) => show(`Step ${number} of ${of}`),
      signal: stop.signal,
    });
    transport.end();
    show(verdictText(result, "en")); // 日本語は "ja"
    show(renderCheck(result)); // GitHubで報告するための表
    show(transport.lines.join("\n")); // 送った内容と受け取った内容
  } catch (error) { // アダプタが選ばれない、見つからない、または中止した
    show(nextStep(error.message, transport?.describe(), { lang: "en", where: "page" }));
  }
}

await check(serialAdapter);
```

- `verdict(result)` は、`no_adapter`、`adapter_lacks_commands`、`car_silent`、`partly`、`works` のどれかです。`verdictText` は、それを持ち主に、次にすることと合わせて伝えます。車が答えないときは、まずイグニッション、次に、このアダプタを別の車で試すか、借りたアダプタをこの車で試します。最新の車の一部のように、応答しても普通の問い合わせに答えない車も `car_silent` ですが、伝える文は別です。アダプタではない機器を選んだときも、`no_adapter` ですが、別の機器を選ぶよう伝えます。チップが互換品でも、使えれば `works` で、互換品であることは後ろに書きます。
- `result.steps` の1つ1つに、`name`、何か読めたか（`read`）、問題があれば `error` が入っています。`nextStep` は、これらのエラーにも答えます。
- `checkCar` がエラーを投げるのは、`signal` で中止したときだけです。ただし、アダプタがなければ、その前に `requestPort` や `probeSerial` のところで終わるので、`catch` が必要です。確認には、レポートより時間がかかります。
- 読み取りは1つずつ行い、同時に2つ始めないでください。`Recording` と `AbortController` は1回の読み取りにだけ使えます。「中止」のあとは、新しく作ってください。
- 結果にも、表にも、記録にも、ポート、アドレス、車の番号は入りません。表に入るのは故障コードの件数で、どのコードかは入りません。ただし、失敗した項目には車の答えがそのまま載ることがあり、そこからコードが分かる場合があります。記録には、故障コード、センサーの値、制御ユニットの名前とソフトウェアの番号が入ります。送る前に内容を持ち主に見せ、GitHubの報告は公開されることを伝えてください。
- いちばん助かるのは記録です。車がなくても再生して調べられます（`node test/replay.mjs <file>`）。
