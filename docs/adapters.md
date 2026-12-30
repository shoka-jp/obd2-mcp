# Choosing and plugging in an OBD-II adapter / OBD-IIアダプタの選び方と差し方

[English](#english) | [日本語](#日本語) | [Español (guía rápida)](./adapters.es.md)

This project has not yet verified any real adapter or vehicle, and does not recommend a specific product. This page explains which kinds of adapters can work with obd2-mcp on a computer, so you can avoid buying one that cannot.

このプロジェクトはまだ実際のアダプタや車両で検証しておらず、特定の製品を推奨するものではありません。このページでは、パソコンのobd2-mcpで使えるアダプタの種類を説明し、使えないものを買わずに済むようにします。

## English

### Which adapters can work

obd2-mcp talks to **ELM327-compatible** adapters, the common low-cost kind. Check the product description for "ELM327". What matters next is **how it connects to your computer**:

| Connection | Works with obd2-mcp on a computer? | Notes |
|---|---|---|
| **USB cable** | Yes | The simplest choice. The computer may need a driver for the adapter's USB chip (often CH340, FTDI, PL2303 or CP210x); Windows usually installs it automatically. |
| **Bluetooth "Classic" (SPP)** | Yes | The box says "Bluetooth 2.0", "2.1" or "3.0", or that it is for Windows. Pair it in the computer's Bluetooth settings when it is plugged into the car. On Linux, pairing alone does not create a serial port; bind it with `rfcomm` as the [troubleshooting guide](./troubleshooting.md#bluetooth-adapters) describes (not tested with a real adapter). |
| **Bluetooth LE only** (often labeled "BLE" or "Bluetooth 4.0" and sold for iPhone) | **Not with the Claude Desktop extension or the Claude Code plugin** | There are two other ways, neither tested with a real adapter yet: [a page in the browser](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) and, since v0.10.0, obd2-mcp installed with npm or from source ([steps for both](#bluetooth-le-only-adapters-experimental)). Some adapters support both kinds of Bluetooth: look for "Windows" in the description. "Android" is not enough, because Android phones can use both kinds. |
| **WiFi** | **Only with a second internet connection**, or [read now, ask later](#without-internet-at-the-car) | Your computer joins the adapter's own WiFi network and then usually has no internet, which Claude needs to answer. It takes another connection at the same time, for example a phone connected by USB cable (tethering); this has not been tested. The address is often `192.168.0.10`, port `35000`; check the manual. |

**Only an Android phone at hand?** [The page that reads a car](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html), opened in Chrome, is made to read it through a Bluetooth adapter of either kind, without obd2-mcp on a computer (not tested with a real adapter yet).

Very cheap copies sometimes behave unreliably. If connecting keeps failing even with the ignition on, the adapter itself may be the cause ([how to tell](./troubleshooting.md#is-it-the-adapter-or-the-car)).

### Will your car answer?

The 16-pin socket alone does not mean that a car can be read. Many electric cars do not answer the usual OBD-II requests, and neither do some of the newest cars: they follow a newer standard (SAE J1979-2), which obd2-mcp cannot read yet. Some cars sold in Japan before about 2008 answer only the maker's own tester. Others use an older protocol: since v0.10.0, obd2-mcp is made to read them too, but this was tested with simulated replies only ([more about these cars](./troubleshooting.md#cars-from-before-about-2008-older-protocols)).

### Where to plug it in

The OBD-II port is a 16-pin socket, usually **under the dashboard on the driver's side**, within reach of the steering wheel; sometimes it is behind a small cover. The car's owner's manual shows the exact place.

### At home

- [Install obd2-mcp](../README.md#install) and try it with the simulated car.
- Have a **computer you can take to the car, and internet for it there**, for example through your phone's hotspot. Claude does not work offline.
- Connect a USB adapter to the computer once, so that it can install a driver while it is online. A Bluetooth or WiFi adapter gets its power from the car, so the computer cannot find it at home.

### At the car

1. Park safely. Plug the adapter in and turn the **ignition on** (the engine can stay off, or idle outdoors).
2. Connect the USB cable, pair the Bluetooth adapter in the computer's settings (a PIN is often `1234` or `0000`; [two names? which one to pair](#two-names-for-one-adapter)), or join the WiFi adapter's network.
3. Ask Claude: *"Connect to my car's adapter."* It finds the adapter and connects after asking you. If something fails, Claude explains the next step, and the [troubleshooting guide](./troubleshooting.md) has more.
4. **Unplug the adapter when you are done.** Many adapters draw power all the time and can drain the battery if left in for days. Do not drive with a cable or adapter in the way of the pedals.

### Without internet at the car

Claude cannot answer without internet, but obd2-mcp can read without it. So read the car first, and ask later. This needs [Node.js](https://nodejs.org/) 22 or 24. After installing it, and while you are still online, open the Terminal, or on Windows the Command Prompt (type `cmd` in the Start menu; PowerShell may refuse the commands), and install the command:

```bash
npm install -g https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz
obd2-mcp --version
```

The second line shows the version. If the first one ends with `EACCES` (macOS or Linux), put `sudo` and a space in front of it. Starting it with `npx` instead does not work here: `npx` needs the internet every time.

At the car, plug the adapter in and turn the ignition on. For a WiFi adapter, join its network and add `--wifi`.

```bash
obd2-mcp --report --save car-reports
```

It shows a report that you can read yourself, and keeps it in the folder `car-reports`: as text (`.txt`) and as data (`.json`), without the VIN or chassis number. If the car cannot be read, it says what to do next. That folder is where you ran the command, usually in your user folder: `explorer .` (Windows) or `open .` (macOS) in the same terminal shows it. Back online, there are two ways to ask about it:

- **Attach the text file to a chat** with Claude or another AI app, also on the phone if you send it there: *"What do these readings mean, and what should I check first?"*
- **Claude Desktop extension:** choose this folder once as **Report history folder** in the settings of the extension, and restart Claude Desktop. From then on, ask: *"Show me the last saved report of my car, and explain it."* Claude can also compare it with later ones.

### Two names for one adapter

An adapter with both kinds of Bluetooth can appear twice, for example as `Android-Vlink` and `IOS-Vlink`. **In the Bluetooth settings, pair the one with "Android" in its name,** also on a Mac or a Windows computer: that is classic Bluetooth. The one with "IOS" is Bluetooth LE. Do not pair it; it is for the [two ways below](#bluetooth-le-only-adapters-experimental).

These are the names of some Vgate adapters, from a [list in issue #224](https://github.com/shoka-jp/obd2-mcp/issues/224#issuecomment-8205965376) of 30 December 2026:

| Vgate adapter | Classic Bluetooth: pair it | Bluetooth LE: do not pair it |
|---|---|---|
| iCar Pro, iCar Pro 2S | `Android-Vlink` | `IOS-Vlink` |
| vLinker MC+ | `vLinker MC-Android` | `vLinker MC-IOS` |
| vLinker BM+ | `vLinker BM-Android` | `vLinker BM-IOS` |
| vLinker FD+ | `vLinker FD-Android` | `vLinker FD-IOS` |
| vLinker MC, BM, FD | `vLinker MC`, `vLinker BM`, `vLinker FD` | none |

- **PIN:** `1234`.
- **Made before 10 September 2020:** a vLinker MC+ shows up as `vLinker MC` (classic) and `vLinker MC+` (Bluetooth LE). Pair the one without the plus. It is the same with BM+ and FD+.
- **WiFi models:** the network has the name `vLinker MC`, `vLinker BM` or `vLinker FD`, and the adapter is at `192.168.0.10`, port `35000`.

obd2-mcp recognizes all of these Bluetooth names, and the list says that every Bluetooth LE model uses a layout that it knows (`18F0`). **Nobody has tried one of these adapters with obd2-mcp yet.** The list was posted in the name of Vgate; this project has not checked it.

### Bluetooth LE-only adapters (experimental)

**This has been checked with simulated Bluetooth devices only, not with a real adapter.** If you are buying an adapter, choose USB or classic Bluetooth.

**In the browser, nothing to install:** open [the page that reads a car](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) in Chrome on an Android phone, or in Chrome or Edge on a computer with Windows or macOS. Do not pair the adapter, and choose "One that has never asked for pairing". The page shows the readings, and you can copy a question about them for Claude or another AI app.

**With obd2-mcp itself,** since v0.10.0, but not in the Claude Desktop extension or the Claude Code plugin: you need Node.js and a terminal.

1. Add the Bluetooth library [`@stoprocent/noble`](https://github.com/stoprocent/noble), which is not installed with obd2-mcp. Run this in your clone of this repository, then restart the server:
   - Windows and macOS: `npm install --no-save @stoprocent/noble`
   - Linux: `npm install --no-save @stoprocent/noble dbus-next`, both packages in one command. Also set the environment variable `NOBLE_BINDINGS=dbus` where you set `OBD2MCP_CONNECTION`, or in a terminal as in `NOBLE_BINDINGS=dbus obd2-mcp --check --ble`: the library then uses the system's Bluetooth service (BlueZ) and needs no extra rights.

   Every later `npm install` or `npm ci` in the clone removes these packages again, so repeat the command after it. For a global npm install of obd2-mcp, use `npm install -g` instead of `npm install --no-save`. If you start the release package with `npx` or `npm exec`, install nothing and add `--package=@stoprocent/noble` to that command instead, next to the `--package` that is already there (on Linux also `--package=dbus-next`).
2. Do not pair the adapter in the Bluetooth settings, and close phone apps that use it: a BLE adapter usually accepts one connection at a time.
3. Ask Claude to look for a Bluetooth LE adapter (`find_adapter` with `include_ble`), or run `obd2-mcp --check --ble`. It scans for a few seconds, contacts only devices named like an adapter (for example `IOS-Vlink` or `OBDII`) and asks each to identify itself (`ATZ`). Other devices nearby are not contacted.
4. The connection value looks like `ble:d2e2f3010203`. On macOS it is a longer ID that is different on every computer. A device name is not accepted, because a neighbor's adapter can have the same name.

Only four common serial layouts are recognized (services `18F0`, `FFF0`, `FFE0` and Nordic UART); any other device is disconnected without sending it anything, and the error lists its services. If something fails, see [troubleshooting](./troubleshooting.md#bluetooth-le-adapters-experimental).

## 日本語

### 使えるアダプタ

obd2-mcpは、広く出回っている安価な **ELM327互換** アダプタに対応しています。商品説明に「ELM327」とあるか確認してください。次に大事なのは、**パソコンとのつなぎ方**です。

| つなぎ方 | パソコンのobd2-mcpで使えるか | 注意点 |
|---|---|---|
| **USBケーブル** | 使えます | いちばん簡単です。アダプタのUSBチップ（CH340、FTDI、PL2303、CP210xなど）のドライバーが必要な場合がありますが、Windowsでは多くが自動で入ります。 |
| **Bluetooth（クラシック、SPP）** | 使えます | 箱や商品説明に「Bluetooth 2.0」「2.1」「3.0（BT3.0）」、または「Windows対応」とあるものです。車に挿した状態で、パソコンのBluetooth設定からペアリングします。Linuxではペアリングだけではシリアルポートが作られないため、[トラブルシューティング](./troubleshooting.md#bluetoothアダプタ)の手順で `rfcomm` を使って割り当てます（実機では未検証）。 |
| **Bluetooth LEのみ**（「BLE」「Bluetooth 4.0」と書かれ、iPhone向けとして売られていることが多い） | **Claude Desktopの拡張機能とClaude Codeのプラグインでは使えません** | ほかに2つの方法があります。[ブラウザーのページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)と、npmかソースから入れたobd2-mcp（v0.10.0以降）です（[どちらの手順も、ここに](#bluetooth-le専用アダプタ実験的)）。どちらも、実際のアダプタでは未検証です。両方のBluetoothに対応した製品もあるので、商品説明に「Windows」とあるか確認してください。Androidのスマートフォンはどちらの方式にも対応しているので、「Android対応」だけでは見分けられません。 |
| **WiFi** | **別のインターネット接続が同時にあるときだけ**。または[先に読んで、後で聞く](#車のそばでネットが使えないとき) | パソコンをアダプタ自身のWiFiにつなぐと、多くの場合インターネットが使えなくなり、Claudeが答えられません。スマートフォンをUSBケーブルでつなぐ（USBテザリング）など、別の接続が同時に必要です（未検証）。アドレスは `192.168.0.10`、ポート `35000` が多いですが、説明書で確認してください。 |

**手元にあるのがAndroidのスマートフォンだけなら：** [車を読み取るページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)をChromeで開きます。どちらの種類のBluetoothのアダプタでも読めるように作ってあり、パソコンのobd2-mcpは要りません（実際のアダプタでは未検証です）。

極端に安いコピー品は動作が不安定なことがあります。イグニッションをONにしても接続に失敗し続ける場合は、アダプタ自体が原因の可能性もあります（[見分け方](./troubleshooting.md#アダプタのせいか車のせいか)）。

### 車は応答するか

16ピンのコネクタがあっても、読み取れるとは限りません。多くの電気自動車は、通常のOBD-IIの要求に応答しません。一部の最新の車も同じで、新しい規格（SAE J1979-2）を使っており、obd2-mcpはまだ読み取れません。おおむね2008年より前の国内向けの車には、メーカーの診断機にしか応答しないものがあります。古い通信規格を使う車にはv0.10.0で対応しましたが、模擬の応答で確かめただけです（[詳しく](./troubleshooting.md#おおむね2008年より前の車古い通信規格)）。

### 差し込む場所

OBD-IIポートは16ピンのコネクタで、多くは**運転席側のダッシュボード下**、ハンドルの近くにあります。小さなカバーの裏にあることもあります。正確な場所は車の取扱説明書で確認できます。

### 家ですること

- [obd2-mcpをインストール](../README.ja.md#インストール)し、模擬車両で試します。
- **車のそばに持って行けるパソコンと、そこで使えるインターネット**（スマートフォンのテザリングなど）を用意します。Claudeはオフラインでは動きません。
- USBアダプタは、ネットにつながっているうちに一度パソコンにつなぎ、ドライバーが入るようにしておきます。BluetoothとWiFiのアダプタは車から電気をもらって動くため、家ではパソコンから見つかりません。

### 車のそばですること

1. 安全な場所に停車します。アダプタを挿し、**イグニッションをON**にします（エンジンは止めたまま、または屋外でアイドリング）。
2. USBはケーブルをパソコンにつなぎます。Bluetoothはパソコンの設定でペアリングします（PINは `1234` か `0000` が多いです。[名前が2つ出たら、どちらをペアリングするか](#名前が2つ出るアダプタ)）。WiFiはアダプタのWiFiにつなぎます。
3. Claudeに「車のアダプタにつないで」と頼みます。アダプタを探し、確認のうえ接続します。うまくいかないときはClaudeが次の手順を説明します。詳しくは[トラブルシューティング](./troubleshooting.md#日本語)を参照してください。
4. **使い終わったらアダプタを抜きます。** 常に電気を使うアダプタが多く、何日も挿したままだとバッテリーが上がることがあります。ケーブルやアダプタがペダルの邪魔になる状態で運転しないでください。

### 車のそばでネットが使えないとき

Claudeはネットがないと答えられませんが、obd2-mcpはネットがなくても車を読めます。先に読んでおいて、後で聞きましょう。[Node.js](https://nodejs.org/) 22または24が必要です。入れたあと、ネットにつながっているうちに、ターミナル（Windowsではコマンドプロンプト。スタートメニューで `cmd` と入力します。PowerShellでは実行できないことがあります）を開き、コマンドをインストールしておきます。

```bash
npm install -g https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz
obd2-mcp --version
```

2行目でバージョンが表示されれば完了です。1行目が `EACCES` で終わったら（macOSとLinux）、先頭に `sudo` と空白を付けてやり直します。`npx` で起動する方法は、ここでは使えません。`npx` は毎回インターネットを必要とするためです。

車のそばでは、アダプタを挿してイグニッションをONにします。WiFiのアダプタでは、アダプタのWiFiにつなぎ、`--wifi` を加えます。

```bash
obd2-mcp --report --lang ja --save car-reports
```

自分でも読めるレポートが表示され、`car-reports` フォルダに、文章（`.txt`）とデータ（`.json`）で残ります。VINや車台番号は含みません。車を読めないときは、次にすることを日本語で表示します。このフォルダは、コマンドを実行した場所（多くはユーザーのフォルダ）にできます。同じターミナルで `explorer .`（Windows）か `open .`（macOS）を実行すると表示されます。ネットにつながったら、次のどちらかで聞けます。

- **文章のファイルを、チャットに添付する。** Claudeでも、ほかのAIアプリでも構いません。スマートフォンにファイルを送れば、スマートフォンからでも聞けます。「この読み取り結果は何を意味しますか？最初に何を確認すればいいですか？」と聞きます。
- **Claude Desktopの拡張機能を使う。** 拡張機能の設定の **Report history folder** に一度このフォルダを選び、Claude Desktopを再起動します。その後は、「保存してある最新の車のレポートを見せて、説明して」と頼むだけです。後のレポートと比べることもできます。

### 名前が2つ出るアダプタ

両方のBluetoothに対応したアダプタは、`Android-Vlink` と `IOS-Vlink` のように、名前が2つ出ることがあります。**Bluetoothの設定では、MacでもWindowsでも、「Android」と付くほうをペアリングします。** こちらがクラシックBluetoothです。「IOS」と付くほうはBluetooth LEです。ペアリングはせず、[下の2つの方法](#bluetooth-le専用アダプタ実験的)で使います。

Vgateのアダプタのうち、一部の名前です。[Issue #224に書き込まれた一覧](https://github.com/shoka-jp/obd2-mcp/issues/224#issuecomment-8205965376)（2026年12月30日）によります。

| Vgateのアダプタ | クラシックBluetooth（ペアリングする） | Bluetooth LE（ペアリングしない） |
|---|---|---|
| iCar Pro、iCar Pro 2S | `Android-Vlink` | `IOS-Vlink` |
| vLinker MC+ | `vLinker MC-Android` | `vLinker MC-IOS` |
| vLinker BM+ | `vLinker BM-Android` | `vLinker BM-IOS` |
| vLinker FD+ | `vLinker FD-Android` | `vLinker FD-IOS` |
| vLinker MC、BM、FD | `vLinker MC`、`vLinker BM`、`vLinker FD` | なし |

- **PIN：** `1234`
- **2020年9月10日より前に作られたもの：** vLinker MC+は、`vLinker MC`（クラシック）と `vLinker MC+`（Bluetooth LE）の2つの名前で出ます。「+」の付かないほうをペアリングします。BM+とFD+も同じです。
- **WiFiのモデル：** WiFiの名前は `vLinker MC`、`vLinker BM`、`vLinker FD` のどれかで、アダプタのアドレスは `192.168.0.10`、ポートは `35000` です。

obd2-mcpは、これらのBluetoothの名前をすべて見分けられます。一覧によると、Bluetooth LEのモデルは、どれもobd2-mcpが対応している構成（`18F0`）です。**ただし、これらのアダプタをobd2-mcpで試した人は、まだいません。** 一覧はVgateの名前で書き込まれたもので、このプロジェクトでは、まだ確かめていません。

### Bluetooth LE専用アダプタ（実験的）

**模擬のBluetooth機器だけで確認しており、実際のアダプタでは未検証です。** これからアダプタを買う場合は、USBかクラシックBluetoothを選んでください。

**ブラウザーで（インストール不要）：** [車を読み取るページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)を、AndroidのスマートフォンのChromeか、パソコン（WindowsかmacOS）のChromeかEdgeで開きます。アダプタはペアリングせず、「ペアリングを求められたことがないもの」を選びます。読み取った内容が表示され、それについてClaudeなどのAIに聞くための文章をコピーできます。

**obd2-mcp本体で：** v0.10.0からの機能で、Claude Desktopの拡張機能とClaude Codeのプラグインでは使えません。Node.jsとターミナルが必要です。

1. obd2-mcpには含まれないBluetoothライブラリ [`@stoprocent/noble`](https://github.com/stoprocent/noble) を追加します。このリポジトリのクローン内で次のコマンドを実行し、サーバーを再起動します。
   - Windows・macOS: `npm install --no-save @stoprocent/noble`
   - Linux: `npm install --no-save @stoprocent/noble dbus-next`（2つのパッケージを1回のコマンドで入れます）。さらに、`OBD2MCP_CONNECTION` と同じ場所で環境変数 `NOBLE_BINDINGS=dbus` を設定します（ターミナルでは `NOBLE_BINDINGS=dbus obd2-mcp --check --ble` のように指定します）。ライブラリがOSのBluetoothサービス（BlueZ）を使うようになり、追加の権限は不要です。

   あとからクローン内で `npm install` や `npm ci` を実行すると、これらのパッケージは消えます。そのたびに同じコマンドを実行してください。obd2-mcpをnpmでグローバルに入れた場合は、`npm install --no-save` の代わりに `npm install -g` を使います。リリースパッケージを `npx` や `npm exec` で起動している場合は、何も入れずに、そのコマンドの `--package` の隣に `--package=@stoprocent/noble` を加えます（Linuxでは `--package=dbus-next` も）。
2. Bluetooth設定ではアダプタをペアリングしないでください。アダプタを使うスマートフォンのアプリは閉じてください。BLEアダプタの多くは、同時に1台としか接続できません。
3. Claudeに「Bluetooth LEのアダプタを探して」と頼むか（`find_adapter` の `include_ble`）、`obd2-mcp --check --ble` を実行します。数秒間スキャンし、`IOS-Vlink` や `OBDII` などアダプタらしい名前の機器にだけ接続して、識別コマンド（`ATZ`）を送ります。近くのほかの機器には接続しません。
4. 接続値は `ble:d2e2f3010203` のような形です。macOSではもっと長いIDで、パソコンごとに異なります。近所のアダプタが同じ名前の場合があるため、機器名は指定できません。

対応する通信の構成は、よく使われる4種類（サービス `18F0`・`FFF0`・`FFE0`・Nordic UART）だけです。それ以外の機器には何も送らずに切断し、エラーにその機器のサービスを表示します。うまくいかないときは[トラブルシューティング](./troubleshooting.md#bluetooth-leアダプタ実験的)を参照してください。
