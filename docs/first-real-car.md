# The first try with a real car (20 minutes) / 初めて実車で試す（20分）

[English](#english) | [日本語](#日本語)

## English

obd2-mcp has been tested with simulated cars only, and nobody has reported a real one yet. If you have an ELM327 adapter and a car, your report could be the first. It helps just as much when something fails.

Everything here only reads. Codes are not cleared, and the VIN or chassis number is not asked for.

### At home

1. [Install obd2-mcp](../README.md#install) and try the simulated car once.
2. For the check in step 2 below you need [Node.js](https://nodejs.org/) 22 or 24 and a terminal. Run this once now, so that nothing has to be downloaded at the car:

   ```bash
   npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp --version
   ```

3. Choose the car. One from about 2008 or later is the best start: [some older cars](./troubleshooting.md#cars-from-before-about-2008-older-protocols), above all those sold in Japan, do not answer at all. With a second car you can tell whether the car or the adapter is the reason.
4. Charge the computer. Claude needs the internet at the car, for example through your phone's hotspot. The check does not.

### At the car

1. Park, [plug the adapter in](../README.md#connecting-a-real-car) and turn the ignition on. Pair a Bluetooth adapter in the computer's settings.
2. Run the check. It takes a minute or two, and writes down what the adapter and the car have said:

   ```bash
   npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp --check --record my-car.txt
   ```

3. Start the engine outdoors. Ask Claude *"Connect to my car's adapter"* and then *"Read a diagnostic report"*.
4. **Compare with the dashboard:** is the engine warning light on or off, as Claude says? Do engine speed and coolant temperature fit? Only this shows that the values are right, not just that something was read.
5. Unplug the adapter.

### If something does not work

| What you see | Where to look |
|---|---|
| No adapter is found | At the adapter and the computer: paired? The right kind? ([adapters](./adapters.md)) |
| The adapter answers, the car does not | At the ignition first, then try a second car |
| Some lines of the table say `failed` | In the recording. Please send it: with it we can look for the reason without your car |

### Tell us

Fill in the [real setup report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml): paste the table, and drag `my-car.txt` into the field about errors. The file holds no VIN or chassis number, no port and no address. Read it before you send it, because the report is public.

## 日本語

obd2-mcpは、模擬の車でしか試せていません。実車の報告は、まだ1件も届いていません。ELM327アダプタと車をお持ちなら、あなたの報告が最初の1件になるかもしれません。うまくいかなかった場合も、同じくらい役に立ちます。

ここでするのは読み取りだけです。コードは消しません。VINや車台番号も読みません。

### 家ですること

1. [obd2-mcpをインストール](../README.ja.md#インストール)して、模擬車両を一度試します。
2. 下の手順2の確認には、[Node.js](https://nodejs.org/) 22または24とターミナルが必要です。車のそばでダウンロードしなくて済むように、今のうちに一度実行しておきます。

   ```bash
   npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp --version
   ```

3. 試す車を選びます。2008年ごろ以降の車から始めるのがおすすめです。[古い車の一部](./troubleshooting.md#おおむね2008年より前の車古い通信規格)、とくに国内向けの車には、まったく応答しないものがあります。もう1台あると、車のせいかアダプタのせいかを見分けられます。
4. パソコンを充電します。車のそばでClaudeを使うには、スマートフォンのテザリングなどのインターネットが必要です。手順2の確認には要りません。

### 車のそばですること

1. 停車して[アダプタを挿し](../README.ja.md#実車への接続)、イグニッションをONにします。Bluetoothのアダプタは、パソコンの設定でペアリングします。
2. 確認のコマンドを実行します。1〜2分かかります。アダプタと車が返した内容も、ファイルに書き残します。

   ```bash
   npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp --check --record my-car.txt
   ```

3. 屋外でエンジンをかけます。Claudeに「車のアダプタにつないで」、続けて「診断レポートを読んで」と頼みます。
4. **メーターと比べます。** エンジン警告灯は、Claudeの言うとおり点いて（消えて）いますか？エンジン回転数と水温は合っていますか？何かが読めただけでなく、値が正しいことは、これでしか分かりません。
5. アダプタを抜きます。

### うまくいかないとき

| 見えること | 確かめるところ |
|---|---|
| アダプタが見つからない | アダプタとパソコン：ペアリングしたか、使える種類か（[アダプタ](./adapters.md#日本語)） |
| アダプタは応答するが、車が応答しない | まずイグニッション。次に、別の車で試す |
| 表の一部に `failed` とある | 記録したファイル。送っていただければ、車がなくても原因を調べられます |

### 結果を知らせる

[実機での動作報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)に、表を貼り付け、エラーの欄に `my-car.txt` をドラッグしてください。ファイルには、VINや車台番号、ポート名、アドレスは入っていません。報告は公開されるので、送る前に一度目を通してください。
