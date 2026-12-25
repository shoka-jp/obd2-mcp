# The first try with a real car (20 minutes) / 初めて実車で試す（20分）

[English](#english) | [日本語](#日本語)

## English

obd2-mcp has been tested with simulated cars only, and nobody has reported a real one yet. If you have an ELM327 adapter and a car, your report could be the first. It helps just as much when something fails.

Everything here only reads. Codes are not cleared, and the VIN or chassis number is not asked for.

**Only a few minutes, and you don't want to install anything?** Open [the page that reads a car](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) in Chrome on an Android phone, or in Chrome or Edge on a computer. It is made for USB adapters (on a computer) and for both kinds of Bluetooth, but nobody has tried it with a real one yet, either. WiFi adapters and iPhones cannot be used. It reads with the code of obd2-mcp, so [a report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml) about it is just as useful. The steps below take longer, and they always write down what the adapter and the car have said; the page offers that only when something could not be read.

### At home

1. [Install obd2-mcp](../README.md#install) and try the simulated car once.
2. At the car, the check runs in a terminal, without Claude. Install obd2-mcp there, too, so that nothing has to be downloaded at the car. You need [Node.js](https://nodejs.org/) 22 or 24. After installing it, open the Terminal, or on Windows the Command Prompt (type `cmd` in the Start menu; PowerShell may refuse the commands), and enter these two lines:

   ```bash
   npm install -g https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz
   obd2-mcp --version
   ```

   The second one shows the version. If the first one ends with `EACCES` (macOS or Linux), put `sudo` and a space in front of it.
3. Connect a USB adapter to the computer once, so that it can install a driver while it is online. A Bluetooth or WiFi adapter gets its power from the car and cannot be found at home.
4. Choose the car. One from about 2008 or later is the best start: [some older cars](./troubleshooting.md#cars-from-before-about-2008-older-protocols), above all those sold in Japan, do not answer at all. With a second car you can tell whether the car or the adapter is the reason.
5. Charge the computer. Claude needs the internet at the car, for example through your phone's hotspot. The check in the terminal does not.

### At the car

1. Park with the parking brake on, [plug the adapter in](../README.md#connecting-a-real-car) and turn the ignition on. Pair a Bluetooth adapter in the computer's settings, or join the network of a WiFi adapter.
2. Run the check. It takes a minute or two, and writes down what the adapter and the car have said. For a WiFi adapter, add `--wifi`. To run it again, choose another file name.

   ```bash
   obd2-mcp --check --record my-car.txt
   ```

3. Start the engine, outdoors only. Ask Claude *"Connect to my car's adapter"* and then *"Read a diagnostic report"*. No Claude or no internet there, or a WiFi adapter (its network usually has none)? Then enter `obd2-mcp --report` instead, for WiFi with `--wifi`: it shows the same readings in the terminal.
4. **Compare with the dashboard while the engine is running:** is the engine warning light on or off, as Claude or the report says? Do engine speed and coolant temperature fit? Only this shows that the values are right, not just that something was read. (Before the engine starts, this light is normally on in any car, to show that the lamp works.)
5. Switch off and unplug the adapter. Left in for days, it can drain the battery.

### If something does not work

| What you see | Where to look |
|---|---|
| No adapter is found | At the adapter and the computer: ignition on, paired, the right kind? ([adapters](./adapters.md)) |
| The adapter answers, the car does not | At the ignition first, then try a second car ([adapter or car?](./troubleshooting.md#is-it-the-adapter-or-the-car)) |
| Some lines of the table say `failed` | In the recording. Please send it: with it we can look for the reason without your car |

### Tell us

Fill in the [real setup report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml). It needs a free GitHub account, and it is public. Paste the table, and drag `my-car.txt` into the field "What worked and what did not". The file is in the folder where you ran the check, usually your user folder: `explorer .` (Windows) or `open .` (macOS) in the same terminal shows it.

The file holds trouble codes, sensor values, and the names and software numbers of the car's control modules. It holds no VIN or chassis number, no port and no address. Read it before you send it.

## 日本語

obd2-mcpは、模擬の車でしか試せていません。実車の報告は、まだ1件も届いていません。ELM327アダプタと車をお持ちなら、あなたの報告が最初の1件になるかもしれません。うまくいかなかった場合も、同じくらい役に立ちます。

ここでするのは読み取りだけです。コードは消しません。VINや車台番号も読みません。

**数分で、何もインストールせずに試すなら：** [車を読み取るページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)を、AndroidのスマートフォンのChromeか、パソコンのChromeかEdgeで開きます。USBのアダプタ（パソコンで）と、どちらの種類のBluetoothのアダプタでも使えるように作ってありますが、こちらも、本物のアダプタではまだだれも試していません。WiFiのアダプタと、iPhoneでは使えません。読み取りにはobd2-mcpのコードを使っているので、そこで試した結果の[報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)も、同じように役に立ちます。下の手順は時間がかかりますが、アダプタと車が返した内容を、必ずファイルに残します。ページで残せるのは、読めないものがあったときだけです。

### 家ですること

1. [obd2-mcpをインストール](../README.ja.md#インストール)して、模擬車両を一度試します。
2. 車のそばでの確認は、Claudeを使わず、ターミナルで行います。その場でダウンロードしなくて済むように、ターミナル用にもインストールしておきます。[Node.js](https://nodejs.org/) 22または24が必要です。入れたあとで、ターミナル（Windowsではコマンドプロンプト。スタートメニューで `cmd` と入力します。PowerShellでは実行できないことがあります）を開き、次の2行を入力します。

   ```bash
   npm install -g https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz
   obd2-mcp --version
   ```

   2行目でバージョンが表示されれば完了です。1行目が `EACCES` で終わったら（macOSとLinux）、先頭に `sudo` と空白を付けてやり直します。
3. USBのアダプタは、一度パソコンにつなぎ、ネットにつながっているうちにドライバーを入れておきます。BluetoothやWiFiのアダプタは車から電気をもらうので、家では見つかりません。
4. 試す車を選びます。2008年ごろ以降の車から始めるのがおすすめです。[古い車の一部](./troubleshooting.md#おおむね2008年より前の車古い通信規格)、とくに国内向けの車には、まったく応答しないものがあります。もう1台あると、車のせいかアダプタのせいかを見分けられます。
5. パソコンを充電します。車のそばでClaudeを使うには、スマートフォンのテザリングなどのインターネットが必要です。ターミナルでの確認には要りません。

### 車のそばですること

1. 停車してパーキングブレーキをかけ、[アダプタを挿し](../README.ja.md#実車への接続)、イグニッションをONにします。Bluetoothのアダプタはパソコンの設定でペアリングし、WiFiのアダプタはそのネットワークにつなぎます。
2. 確認のコマンドを実行します。1〜2分かかります。アダプタと車が返した内容も、ファイルに書き残します。WiFiのアダプタでは `--wifi` を加えます。もう一度実行するときは、別のファイル名にします。

   ```bash
   obd2-mcp --check --record my-car.txt
   ```

3. 必ず屋外で、エンジンをかけます。Claudeに「車のアダプタにつないで」、続けて「診断レポートを読んで」と頼みます。Claudeを使わないとき、ネットが使えないとき、WiFiのアダプタのとき（つなぐと、多くの場合ネットが使えなくなります）は、代わりに `obd2-mcp --report --lang ja` を実行します。WiFiでは `--wifi` も付けます。同じ内容がターミナルに表示されます。
4. **エンジンをかけたまま、メーターと比べます。** エンジン警告灯は、Claudeやレポートの言うとおり点いて（消えて）いますか？エンジン回転数と水温は合っていますか？何かが読めただけでなく、値が正しいことは、これでしか分かりません。（エンジンをかける前は、ふつうどの車でも警告灯が点きます。ランプが切れていないことを示すためです。）
5. エンジンを切り、アダプタを抜きます。何日も挿したままだと、バッテリーが上がることがあります。

### うまくいかないとき

| 見えること | 確かめるところ |
|---|---|
| アダプタが見つからない | アダプタとパソコン：イグニッションはONか、ペアリングしたか、使える種類か（[アダプタ](./adapters.md#日本語)） |
| アダプタは応答するが、車が応答しない | まずイグニッション。次に、別の車で試す（[アダプタか、車か](./troubleshooting.md#アダプタのせいか車のせいか)） |
| 表の一部に `failed` とある | 記録したファイル。送っていただければ、車がなくても原因を調べられます |

### 結果を知らせる

[実機での動作報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)に書き込みます。無料のGitHubアカウントが必要で、内容は公開されます。表を貼り付け、「動いたこと・動かなかったこと」の欄に `my-car.txt` をドラッグしてください。ファイルは、確認を実行したフォルダ（多くはユーザーのフォルダ）にあります。同じターミナルで `explorer .`（Windows）か `open .`（macOS）を実行すると表示されます。

ファイルに入っているのは、故障コード、センサーの値、車の制御ユニットの名前とソフトウェアの番号です。VINや車台番号、ポート名、アドレスは入っていません。送る前に一度目を通してください。
