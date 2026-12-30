# Connection troubleshooting / 接続のトラブルシューティング

[English](#english) | [日本語](#日本語) | [Español (guía rápida)](./troubleshooting.es.md)

This project has not yet verified a real vehicle or adapter combination. The steps below are general operating-system and ELM327 guidance, not tested compatibility claims. Work with the vehicle safely parked, the ignition on, and the engine off or idling outdoors.

## English

**Jump to:** [no tools in Claude Desktop](#the-server-does-not-start-in-claude-desktop-or-no-tools-appear) · [adapter not found](#find-the-right-connection-value) · [Bluetooth](#bluetooth-adapters) · [USB](#usb-adapters) · [WiFi](#wifi-adapters) · [the adapter answers, the car does not](#the-adapter-answers-but-the-vehicle-does-not) · [the adapter or the car?](#is-it-the-adapter-or-the-car) · [older cars](#cars-from-before-about-2008-older-protocols)

### First, at the car

1. The **ignition is on** (the engine can stay off; with a start button, press it, without touching a pedal, until the warning lights come on), the adapter is pushed in fully, and its light, if it has one, is on.
2. **Bluetooth:** the adapter is paired with this computer, and no phone app or other program is using it. An adapter with Bluetooth LE only, often sold for iPhone, [does not work with the Claude Desktop extension or the Claude Code plugin](./adapters.md#which-adapters-can-work).
3. Ask Claude again: *"Connect to my car's adapter."* If it finds none, go on with [Bluetooth](#bluetooth-adapters), [USB](#usb-adapters) or [WiFi](#wifi-adapters). If [the adapter answers, but the car does not](#the-adapter-answers-but-the-vehicle-does-not), go on there.

Commands on this page, such as `obd2-mcp --list-ports`, need Node.js and a terminal: take the [demo command](../README.md#or-try-it-in-a-terminal-without-claude) of the README and put their option in place of `--demo --summary`. With the Claude Desktop extension, ask Claude instead.

### The server does not start in Claude Desktop, or no tools appear

**Installed as an extension (`.mcpb`)?** Quit Claude Desktop completely and start it again, or turn obd2-mcp off and on under **Settings → Extensions**. You can skip the checks below.

These are general checks for a server started from `claude_desktop_config.json`. The log locations and the restart step follow the Model Context Protocol documentation ("Connect to local MCP servers" and "Debugging", read on 2026-12-03); they were not tried with obd2-mcp in Claude Desktop.

- **Restart completely.** Quit Claude Desktop (closing the window is not enough) and start it again. The configuration is read only at startup.
- **Read the logs.** Claude Desktop writes its MCP logs to `~/Library/Logs/Claude` on macOS, `%APPDATA%\Claude\logs` on Windows and `~/.config/Claude/logs` on Linux. `mcp.log` covers connections and connection failures. `mcp-server-obd2.log` holds what the server wrote to its error output; the file is named after the server's name in the configuration (`obd2` in the README example).
- **Check Node.js.** `node --version` should show 22 or 24, the versions this project is tested with.
- **Run the same command in a terminal.** Run the README demo command. If it fails there too, the cause is Node.js, npm or the network, not Claude Desktop, and the message in the terminal is the one to read. One that names a setting, such as `Invalid OBD2MCP_BAUD` or `Unknown argument`, points to the configuration, not to the adapter.
- **If `npx` is not found.** Use its full path as `command` (`which npx` on macOS/Linux, `where npx` on Windows). On Windows, use `"command": "cmd"` and start `args` with `"/c", "npx"`, as in the README.

Logs can contain your user name and folder paths. Remove them before you paste a log into an issue.

### Find the right connection value

The easiest way is to ask Claude to connect to your adapter: it runs `find_adapter`, which checks adapter-like ports and asks each to identify itself, then `use_adapter`. If that finds nothing, ask Claude to run `list_serial_ports`, or run `obd2-mcp --list-ports`. To identify the adapter, unplug or unpair it, list again, and see which entry disappeared. Then plug it back in (or pair it again) and ask Claude to connect to that `serial:` value; no restart is needed.

With many serial ports, `find_adapter` starts no further check after 30 seconds. Ports it did not get to are listed under `skipped` as "not checked": if one of them may be your adapter, ask Claude to try that connection value.

If listing fails because the optional `serialport` package is missing, reinstall where npm can install it, or use a WiFi adapter (`tcp:<host>:<port>`).

On Linux systems without `udevadm` (some containers, minimal installs and WSL setups), obd2-mcp looks for `/dev/ttyUSB*`, `/dev/ttyACM*` and `/dev/rfcomm*` directly, so listing and `find_adapter` still work, without the port descriptions. If even that is not possible, the error keeps the original `spawn udevadm ENOENT` text; check `ls /dev/ttyUSB* /dev/ttyACM* /dev/rfcomm*` and set `serial:<path>` directly.

### Bluetooth adapters

- Plug the adapter into the car and turn the ignition on, then pair it in the operating system. It gets its power from the car, so the computer cannot find it anywhere else.
- Many low-cost "Bluetooth 4.0 / BLE" adapters do not create a serial port on a computer: see [Bluetooth LE adapters](#bluetooth-le-adapters-experimental) below.
- **Windows:** a paired adapter can get two COM ports. In Bluetooth settings → More Bluetooth settings → COM Ports, use the one marked **Outgoing**.
- **macOS:** if opening a `/dev/tty.*` path waits without a response, try the matching `/dev/cu.*` path.
- **Linux:** pairing alone does not create a serial port. Pair and trust the adapter (for example with `bluetoothctl`: `scan on`, `pair <address>`, `trust <address>`), then bind it to a serial device: `sudo rfcomm bind 0 <address>` creates `/dev/rfcomm0`, which `find_adapter` and `list_serial_ports` can then see (`serial:/dev/rfcomm0`). The binding is gone after a restart, so run it again. The `rfcomm` command is part of BlueZ; some distributions ship it in a separate package for deprecated BlueZ tools. `Permission denied` on `/dev/rfcomm0` is the same serial-group issue as for USB below.
- **Two names for one adapter,** such as `Android-Vlink` and `IOS-Vlink`: pair the one with "Android" ([why, and the names of Vgate adapters](./adapters.md#two-names-for-one-adapter)).
- If pairing asks for a PIN, ELM327 adapters commonly use `1234` or `0000`; the adapter's manual has the right one.
- After pairing, the operating system may show the adapter as "Paired" but not "Connected". That is normal for a serial-port adapter: the connection is made only while a program has the port open.
- **Connecting can take about 10 seconds.** Some adapters are reported to lose the first command right after the link is up. When there is no answer, obd2-mcp sends it again since v0.10.0, up to three times in all. This was checked with simulated adapters only.

### Bluetooth LE adapters (experimental)

Available since v0.10.0, but not in the Claude Desktop extension or the Claude Code plugin, and not tested with a real adapter yet. [How to set it up](./adapters.md#bluetooth-le-only-adapters-experimental). If that is too much work, [the page in the browser](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) reads a car with such an adapter without any installation (also not tested with a real one).

- **The package is missing:** install it as described there, again after every `npm install` or `npm ci` in your clone.
- **Bluetooth is off or not allowed:** turn Bluetooth on. On **macOS**, the app that starts obd2-mcp (for example Terminal) needs permission under System Settings → Privacy & Security → Bluetooth; if the server stops as soon as Bluetooth LE is used, a missing permission is a likely cause. On **Linux**, set `NOBLE_BINDINGS=dbus` and install both packages as described there; without it, the library needs extra rights ([its README](https://github.com/stoprocent/noble#readme)). If you switch Bluetooth off on Linux while data is being read, the server can stop; start it again.
- **The adapter is not found or does not connect:** turn the ignition on, stay within a few meters, and disconnect the adapter from phone apps. Do not pair it. If `find_adapter` lists a device under `skipped` that you recognize as your adapter, ask Claude to try that connection value.
- **The device has no known serial layout:** nothing was sent to it. If it is an ELM327 adapter, please [report](https://github.com/shoka-jp/obd2-mcp/issues/new/choose) its product name and the Bluetooth services that the error lists.

### USB adapters

- **Linux:** `Permission denied` on `/dev/ttyUSB0` or `/dev/ttyACM0` usually means your user is not in the serial group. On Debian and Ubuntu: `sudo usermod -aG dialout $USER`, then sign out and in again. Other distributions may use a different group, such as `uucp`.
- **Windows:** `Access denied` or a busy port usually means another program, such as a scanner app, still has the COM port open. Close it and try again.
- **Windows, and no COM port at all:** the driver for the adapter's USB chip is probably missing. Plug the adapter in while the computer is online, so that Windows can install it, or use the driver that the adapter's manual names.
- **Garbage or no answer:** the speed may be wrong. `find_adapter` tries 38400, 115200 and 9600 baud by itself. If you set the connection yourself, try them with `OBD2MCP_BAUD` (in the extension and the plugin **Serial baud rate**); the default is 38400.

### WiFi adapters

- The computer must join the adapter's WiFi network. It often has no internet access while connected, and then Claude cannot answer. It needs a second connection to the internet at the same time, for example a phone connected by USB cable (tethering; not tested). Without one, [read now and ask later](./adapters.md#without-internet-at-the-car).
- Then ask Claude to connect: `find_adapter` with `include_wifi` tries the usual factory addresses (`192.168.0.10:35000`, and `192.168.0.74:23` for OBDLink MX WiFi) with the identification command only. If yours uses another address, check the adapter's manual.
- A connection that is not accepted within 10 seconds fails with a timeout. Check the network and the address, and check that a firewall does not block the connection.

### The adapter answers, but the vehicle does not

- `UNABLE TO CONNECT` or `BUS INIT: ...ERROR` usually means the adapter could not talk to the vehicle: check that the ignition is on and the adapter is fully seated in the OBD-II port. If that does not help on an older car, see [cars from before about 2008](#cars-from-before-about-2008-older-protocols).
- **Many electric cars and some of the newest cars** do not answer the usual OBD-II requests, even with the ignition on. The newest ones follow a newer standard (SAE J1979-2), which obd2-mcp cannot read yet. This says nothing about trouble codes; a workshop can read them.
- `CAN ERROR`, `BUS ERROR` or `DATA ERROR` means the adapter and the car could not exchange clean data: make sure the ignition is on and try again. If it keeps happening, unplug the adapter, push it back in fully and reconnect; after that, try another adapter. `STOPPED` means the adapter was interrupted; just try again.
- If clearing codes ends with an error, read the codes again before you do anything else: they may have been cleared already.
- `NO DATA` for one reading means the vehicle did not answer that request. Run `read_supported_pids` and request only supported sensors. A missing reading is not a clean result.

### Is it the adapter or the car?

- **Change one of the two.** The same adapter on another car, or a borrowed one on this car, tells more than any setting, and costs nothing.
- **Some cars never answer,** whatever the adapter ([which ones](./adapters.md#will-your-car-answer)).
- **Look at the version in the adapter's name.** Ask Claude to check the connection (`connection_status`), or run `obd2-mcp --check`. The maker of the ELM327 chip released [versions 1.0 to 1.4b and 2.0 to 2.3](https://en.wikipedia.org/wiki/ELM327), so an adapter that calls itself v1.5 holds a copy of the chip. That is no fault, and no reason to buy another one: many copies work.
- **Some copies know only a part of the commands,** often those that call themselves v2.1 or v1.5 ([what users of FORScan have collected](https://forum.forscan.org/viewtopic.php?p=5601)). `obd2-mcp --check` lists the commands that your adapter did not know. If `ATH0` or `ATSP0` is among them, also when you try again, obd2-mcp cannot use this adapter. Without `ATH1`, it cannot read every car. Most of the others do not matter.
- **A phone app reads this car with this adapter, and obd2-mcp does not?** Then the reason is probably obd2-mcp. Please [report it](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml).

### Cars from before about 2008 (older protocols)

Many Japanese cars from before about 2008 do not use CAN for diagnosis but an older protocol on the so-called K-line: ISO 9141-2 or ISO 14230-4 (KWP2000).

- **The first reading can take longer.** The adapter tries one protocol after another, and starting a K-line connection alone takes a few seconds. obd2-mcp waits up to 30 seconds for the car's first answer after connecting; later readings are quick again. Leave the adapter plugged in while it searches: unplugging it or reconnecting starts the search from the beginning.
- **`BUS INIT: OK` is normal** on these cars. `BUS INIT: ...ERROR` means the connection to the car could not be started; check the ignition first.
- **What can be read:** trouble codes, the freeze frame, live data and readiness, and the VIN if the car reports one (cars sold in Japan usually have a shorter chassis number instead of a 17-character VIN; since v0.10.0 that one is read, too). `read_ecu_info` and `read_monitor_tests` work on CAN vehicles only, and most of these cars do not support permanent codes.
- **Several control modules can answer the same request,** for example the engine and an automatic transmission. This also happens on cars that use CAN. Trouble codes are then read from all of them, and `modules` shows which module each code comes from; live values, readiness and the freeze frame are those of the engine module. On older cars whose addresses do not show which module is the engine, the readiness monitors can show it (`engine_module` in the result). If they do not, or the adapter does not show who answered, you get an error that says so instead of a guess.
- **Some of these cars do not answer generic OBD-II requests at all,** although they have the 16-pin connector, because they only use the manufacturer's own protocol. If you still get `UNABLE TO CONNECT` with the ignition on and the adapter fully seated, this may be the reason. It does not mean that no codes are stored: ask a workshop, or use a diagnostic tool made for that make.

This applies since v0.10.0. It was checked with simulated responses only, not on a real K-line car. If you try it, a [real setup report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml) helps, also when it does not work.

### After a timeout or disconnect

If the ignition was switched off, turn it on again. Then ask Claude to reconnect (*"Reconnect to the adapter"*). The `reconnect` tool closes the connection, opens it again and initializes the adapter, without restarting anything; nothing is sent to the car. If the adapter was unplugged, plug it back in first; for classic Bluetooth, check that it is still paired; for WiFi, that the computer is still on the adapter's network. If reconnecting fails, unplug the adapter for a few seconds, plug it back in and reconnect again. After that, restart the MCP server (in Claude Desktop, turn the obd2-mcp extension off and on).

### Report what you found

Open a [real setup report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml) with the operating system, adapter type and model, connection type, what you ran, and the error text. It also helps when something works: reported setups are listed in [compatibility](./compatibility.md). Remove the VIN or chassis number, licence plate, names, contact details, credentials and private network addresses first.

## 日本語

このプロジェクトでは、実車とアダプタの組み合わせをまだ検証していません。以下はOSとELM327に関する一般的な手順で、動作を保証するものではありません。作業は安全な場所に停車し、イグニッションON、エンジン停止または屋外でのアイドリング状態で行ってください。

**項目へ移動：** [Claude Desktopにツールが出ない](#claude-desktopでサーバーが起動しないツールが表示されない) · [アダプタが見つからない](#正しい接続先を調べる) · [Bluetooth](#bluetoothアダプタ) · [USB](#usbアダプタ) · [WiFi](#wifiアダプタ) · [アダプタは応答するが、車が応答しない](#アダプタは応答するが車両が応答しない) · [アダプタか車か](#アダプタのせいか車のせいか) · [古い車](#おおむね2008年より前の車古い通信規格)

### まず、車のそばで確かめること

1. **イグニッションがON**（エンジンは止めたままで大丈夫です。スタートボタンの車では、ペダルを踏まずに、警告灯が点くまでボタンを押します）で、アダプタが奥まで挿さり、ランプがあれば点いている。
2. **Bluetooth：** アダプタがこのパソコンとペアリング済みで、スマートフォンのアプリやほかのソフトが使っていない。Bluetooth LEのみのアダプタ（iPhone用として売られていることが多い）は、[Claude Desktopの拡張機能とClaude Codeのプラグインでは使えません](./adapters.md#使えるアダプタ)。
3. もう一度、Claudeに「車のアダプタにつないで」と頼みます。アダプタが見つからないときは、[Bluetooth](#bluetoothアダプタ)、[USB](#usbアダプタ)、[WiFi](#wifiアダプタ)の項目へ、[アダプタは応答するのに車が応答しないとき](#アダプタは応答するが車両が応答しない)は、その項目へ進んでください。

このページにある `obd2-mcp --list-ports` などのコマンドには、Node.jsとターミナルが必要です。READMEの[デモコマンド](../README.ja.md#claudeを使わずにターミナルで試す)の `--demo --summary --lang ja` を、そのオプションに置き換えて実行します。Claude Desktopの拡張機能を使っている場合は、代わりにClaudeに頼んでください。

### Claude Desktopでサーバーが起動しない、ツールが表示されない

**拡張機能（`.mcpb`）として入れた場合は、** Claude Desktopを完全に終了して起動し直すか、**設定 → 拡張機能** でobd2-mcpをオフにしてからオンにします。下の確認は必要ありません。

`claude_desktop_config.json` から起動するサーバーについての一般的な確認です。ログの場所と再起動の手順は Model Context Protocol のドキュメント（「Connect to local MCP servers」と「Debugging」、2026-12-03 に確認）に基づきます。obd2-mcp を Claude Desktop で動かして確かめたものではありません。

- **完全に再起動する。** Claude Desktopを終了し（ウィンドウを閉じるだけでは不十分です）、起動し直します。設定は起動時にしか読み込まれません。
- **ログを読む。** Claude DesktopはMCPのログを、macOSでは `~/Library/Logs/Claude`、Windowsでは `%APPDATA%\Claude\logs`、Linuxでは `~/.config/Claude/logs` に書き出します。`mcp.log` には接続と接続失敗が、`mcp-server-obd2.log` にはサーバーが標準エラー出力に書いた内容が入ります。ファイル名は設定に書いたサーバー名（READMEの例では `obd2`）になります。
- **Node.jsを確認する。** `node --version` が 22 または 24（このプロジェクトでテストしているバージョン）であることを確認します。
- **同じコマンドをターミナルで実行する。** READMEのデモコマンドを実行します。そこでも失敗するなら、原因はClaude DesktopではなくNode.js、npm、またはネットワークです。ターミナルに出たメッセージを確認してください。`Invalid OBD2MCP_BAUD` や `Unknown argument` のように設定名を示すメッセージは、アダプタではなく設定の問題です。
- **`npx` が見つからない場合。** `command` に絶対パスを指定します（macOS/Linuxは `which npx`、Windowsは `where npx`）。Windowsでは、READMEのとおり `"command": "cmd"` とし、`args` を `"/c", "npx"` から始めます。

ログにはユーザー名やフォルダのパスが含まれることがあります。issueに貼る前に取り除いてください。

### 正しい接続先を調べる

一番かんたんなのは、Claudeに「アダプタにつないで」と頼む方法です。`find_adapter` がアダプタらしいポートを確認し、`use_adapter` で接続します。それで見つからないときは、Claudeに `list_serial_ports` を実行してもらうか、`obd2-mcp --list-ports` を実行します。どれがアダプタか分からないときは、抜く（ペアリングを解除する）前後で一覧を比べます。分かったら、アダプタを挿し直して（またはもう一度ペアリングして）、その `serial:` の値につなぐようClaudeに頼みます。再起動は不要です。

シリアルポートが多い場合、`find_adapter` は30秒を過ぎると新しいポートの確認を始めません。確認できなかったポートは `skipped` に「not checked」と表示されます。その中に自分のアダプタがありそうなら、その接続値を試すようClaudeに頼んでください。

任意依存の `serialport` がないため一覧表示できない場合は、npmがインストールできる環境で入れ直すか、WiFiアダプタ（`tcp:<ホスト>:<ポート>`）を使ってください。

`udevadm` がないLinux環境（一部のコンテナ、最小構成、WSLなど）では、obd2-mcpが `/dev/ttyUSB*`、`/dev/ttyACM*`、`/dev/rfcomm*` を直接探すので、ポート一覧と `find_adapter` はポートの説明なしで使えます。それもできない場合は元の `spawn udevadm ENOENT` を含むエラーになるので、`ls /dev/ttyUSB* /dev/ttyACM* /dev/rfcomm*` でデバイスを確認し、`serial:<パス>` を直接指定してください。

### Bluetoothアダプタ

- アダプタを車に挿してイグニッションをONにしてから、OSでペアリングします。アダプタは車から電気をもらって動くため、車に挿していないとパソコンから見つかりません。
- 安価な「Bluetooth 4.0／BLE」アダプタの多くは、パソコンにシリアルポートを作りません。下の[Bluetooth LEアダプタ](#bluetooth-leアダプタ実験的)を参照してください。
- **Windows:** ペアリングしたアダプタに、COMポートが2つ割り当てられることがあります。Bluetoothの設定 →「その他のBluetooth設定（オプション）」→「COMポート」で、**発信**と表示されたポートを使います。
- **macOS:** `/dev/tty.*` を開いたまま応答がない場合は、対応する `/dev/cu.*` を試してください。
- **Linux:** ペアリングだけではシリアルポートは作られません。アダプタをペアリングして信頼済みにし（例: `bluetoothctl` で `scan on`、`pair <アドレス>`、`trust <アドレス>`）、シリアルデバイスに割り当てます。`sudo rfcomm bind 0 <アドレス>` で `/dev/rfcomm0` が作られ、`find_adapter` と `list_serial_ports` から見えるようになります（`serial:/dev/rfcomm0`）。この割り当ては再起動で消えるので、その都度実行してください。`rfcomm` コマンドはBlueZの一部で、ディストリビューションによっては非推奨ツールの別パッケージに入っています。`/dev/rfcomm0` で `Permission denied` になる場合は、下のUSBと同じシリアル用グループの問題です。
- **`Android-Vlink` と `IOS-Vlink` のように、名前が2つ出る場合：** 「Android」と付くほうをペアリングします（[理由と、Vgateのアダプタの名前](./adapters.md#名前が2つ出るアダプタ)）。
- ペアリングでPINを求められた場合、ELM327アダプタでは `1234` か `0000` がよく使われます。正しい値はアダプタの説明書で確認してください。
- ペアリング後、OSの表示が「ペアリング済み」のままで「接続済み」にならないことがあります。シリアルポート型のアダプタでは正常で、プログラムがポートを開いている間だけ接続されます。
- **接続に10秒ほどかかることがあります。** つながった直後の最初のコマンドを取りこぼすアダプタがあると報告されています。v0.10.0からは、応答がなければ同じコマンドを送り直します（合計で最大3回）。模擬のアダプタだけで確認しています。

### Bluetooth LEアダプタ（実験的）

v0.10.0からの機能ですが、Claude Desktopの拡張機能とClaude Codeのプラグインでは使えず、実際のアダプタでは未検証です。準備のしかたは[こちら](./adapters.md#bluetooth-le専用アダプタ実験的)です。手間がかかるときは、[ブラウザーのページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)でも、何もインストールせずに、この種類のアダプタで車を読めます（こちらも、実際のアダプタでは未検証です）。

- **パッケージがないと表示される:** 上の手順で入れます。クローン内で `npm install` や `npm ci` を実行したあとは、もう一度入れてください。
- **Bluetoothがオフ、または許可されていない:** Bluetoothをオンにします。**macOS** では、obd2-mcpを起動するアプリ（ターミナルなど）に「システム設定 → プライバシーとセキュリティ → Bluetooth」の許可が必要です。Bluetooth LEを使った直後にサーバーが止まる場合は、許可がないことが原因と考えられます。**Linux** では、上の手順のとおり `NOBLE_BINDINGS=dbus` を設定し、2つのパッケージを入れます。設定しない場合、ライブラリに追加の権限が必要です（[ライブラリのREADME](https://github.com/stoprocent/noble#readme)）。Linuxでデータの読み取り中にBluetoothをオフにすると、サーバーが止まることがあります。その場合は起動し直してください。
- **アダプタが見つからない、または接続できない:** イグニッションをONにし、数メートル以内に近づけ、スマートフォンのアプリとの接続を切ります。ペアリングはしないでください。`find_adapter` の `skipped` に自分のアダプタと分かる機器があれば、その接続値を試すようClaudeに頼んでください。
- **対応する通信の構成がないと表示される:** その機器には何も送っていません。ELM327アダプタであれば、製品名と、エラーに表示されたBluetoothのサービスを[報告](https://github.com/shoka-jp/obd2-mcp/issues/new/choose)してください。

### USBアダプタ

- **Linux:** `/dev/ttyUSB0` や `/dev/ttyACM0` で `Permission denied` になる場合、多くはユーザーがシリアル用のグループに入っていません。Debian・Ubuntuでは `sudo usermod -aG dialout $USER` を実行し、ログインし直します。ディストリビューションによっては `uucp` など別のグループです。
- **Windows:** `Access denied` やポート使用中のエラーは、多くの場合ほかのソフト（診断アプリなど）がCOMポートを開いたままです。閉じてから再度お試しください。
- **WindowsにCOMポートが1つも出ない：** アダプタのUSBチップのドライバーが入っていないと考えられます。パソコンをネットにつないだ状態でアダプタを挿し、Windowsにドライバーを入れさせるか、アダプタの説明書にあるドライバーを使います。
- **応答が文字化けする、または応答がない：** 通信速度が合っていない可能性があります。`find_adapter` は38400、115200、9600 bpsを自動で試します。接続先を自分で設定した場合は、`OBD2MCP_BAUD`（拡張機能とプラグインでは **Serial baud rate**）で順に試してください。既定は38400です。

### WiFiアダプタ

- パソコンをアダプタのWiFiに接続します。接続中はインターネットにつながらないことがよくあり、その間はClaudeが答えられません。スマートフォンをUSBケーブルでつなぐ（USBテザリング）など、別のインターネット接続が同時に必要です（未検証）。用意できないときは、[先に読んで、後で聞く](./adapters.md#車のそばでネットが使えないとき)方法があります。
- そのうえでClaudeに接続を頼むと、`find_adapter`（`include_wifi`）がよく使われる初期アドレス（`192.168.0.10:35000`、OBDLink MX WiFiの `192.168.0.74:23`）に識別コマンドだけを送って確かめます。別のアドレスを使うアダプタは説明書で確認してください。
- 10秒以内に接続できない場合はタイムアウトになります。ネットワークとアドレスに加え、ファイアウォールが接続を妨げていないか確認してください。

### アダプタは応答するが車両が応答しない

- `UNABLE TO CONNECT`・`BUS INIT: ...ERROR` は、多くの場合アダプタが車両と通信できていません。イグニッションがONか、アダプタがOBD-IIポートの奥まで差し込まれているか確認します。古い車でそれでも変わらないときは、[おおむね2008年より前の車](#おおむね2008年より前の車古い通信規格)の項目を見てください。
- **多くの電気自動車と一部の最新の車** は、イグニッションがONでも、通常のOBD-IIの要求に応答しません。最新の車は新しい規格（SAE J1979-2）を使っており、obd2-mcpはまだ読み取れません。故障コードの有無を示すものではないので、整備工場で読み取ってもらってください。
- `CAN ERROR`・`BUS ERROR`・`DATA ERROR` は、アダプタと車の間でデータを正しくやり取りできなかったことを示します。イグニッションがONになっていることを確認して、もう一度試してください。繰り返すときは、アダプタを抜いて奥まで挿し直し、再接続します。それでも変わらなければ、別のアダプタを試します。`STOPPED` はアダプタの動作が途中で中断されたという意味なので、もう一度試すだけで大丈夫です。
- コードの消去がエラーで終わったときは、すでに消えている可能性があります。ほかの操作をする前に、もう一度コードを読み取ってください。
- 個別の読み取りで `NO DATA` になるのは、車両がその要求に応答しなかったためです。`read_supported_pids` で対応センサーを確認し、対応しているものだけを要求します。値がないことは「異常なし」を意味しません。

### アダプタのせいか、車のせいか

- **どちらか1つを替えてみます。** 同じアダプタを別の車で試すか、借りたアダプタをこの車で試すのが、どの設定を変えるよりも確実で、お金もかかりません。
- **どのアダプタでも応答しない車もあります**（[どんな車か](./adapters.md#車は応答するか)）。
- **アダプタが名乗るバージョンを見ます。** Claudeに接続の確認（`connection_status`）を頼むか、`obd2-mcp --check` を実行します。ELM327チップのメーカーが出したのは[1.0〜1.4bと2.0〜2.3](https://en.wikipedia.org/wiki/ELM327)だけなので、v1.5と名乗るアダプタには互換チップが入っています。それだけで故障とはいえず、買い替える理由にもなりません。問題なく使えるものも多くあります。
- **コマンドの一部しか知らない互換品もあります。** v2.1やv1.5と名乗るものに多いとされています（[FORScanの利用者がまとめた情報](https://forum.forscan.org/viewtopic.php?p=5601)、英語）。`obd2-mcp --check` は、アダプタが知らなかったコマンドを表示します。やり直しても `ATH0` か `ATSP0` が出るアダプタは、obd2-mcpでは使えません。`ATH1` が出る場合は、読めない車があります。ほかのコマンドは、なくてもほとんど困りません。
- **スマートフォンのアプリなら同じ車と同じアダプタで読めるのに、obd2-mcpでは読めませんか？** それなら、obd2-mcpに原因がありそうです。[お知らせください](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)。

### おおむね2008年より前の車（古い通信規格）

おおむね2008年より前の日本車の多くは、診断の通信にCANを使わず、Kラインと呼ばれる配線による古い通信規格（ISO 9141-2、またはISO 14230-4〔KWP2000〕）を使っています。

- **最初の読み取りに時間がかかることがあります。** アダプタは通信規格を1つずつ順番に試し、Kラインは接続を始めるだけで数秒かかります。obd2-mcpは、接続後に車が最初に応答するまで最長30秒待ちます。その後の読み取りは通常の速さに戻ります。探している間はアダプタを挿したままにしてください。抜いたり再接続したりすると、最初から探し直しになります。
- **`BUS INIT: OK` は正常な表示です。** `BUS INIT: ...ERROR` は車との接続を始められなかったことを示します。まずイグニッションを確認してください。
- **読み取れるもの：** 故障コード、フリーズフレーム、ライブデータ、レディネスと、車が報告する場合はVINです（日本国内向けの車の多くは17文字のVINではなく、それより短い車台番号を使います。v0.10.0からはこの番号も読み取ります）。`read_ecu_info` と `read_monitor_tests` はCAN車だけに対応しています。また、これらの車のほとんどは「消去しても残る故障コード」に対応していません。
- **複数の制御ユニットが同じ要求に応答することがあります**（エンジンと自動変速機など）。CANを使う車でも同じです。その場合、故障コードはすべてのユニットから読み取り、どのユニットのコードかを `modules` に示します。ライブデータ、レディネス、フリーズフレームはエンジンのユニットの値です。アドレスからどれがエンジンか分からない古い車でも、レディネスモニターから分かることがあります（結果の `engine_module`）。それでも分からない場合や、どのユニットの応答かをアダプタが示さない場合は、推測せずその旨のエラーを返します。
- **一般的なOBD-IIの要求にまったく応答しない車もあります。** 16ピンのコネクタがあっても、メーカー独自の通信規格しか使わない車です。イグニッションがONで、アダプタが奥まで挿さっているのに `UNABLE TO CONNECT` になる場合は、これが理由かもしれません。コードが記録されていないという意味ではありません。整備工場に相談するか、そのメーカーに対応した診断機を使ってください。

ここに書いたことはv0.10.0からの動作です。模擬の応答だけで確認したもので、Kラインの実車では確認していません。試した方は、動かなかった場合も含めて[実機での動作報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)をいただけると助かります。

### タイムアウトや切断のあと

イグニッションをOFFにした場合は、もう一度ONにします。それからClaudeに「アダプタに再接続して」と頼んでください。`reconnect` ツールが接続を閉じて開き直し、アダプタを初期化します。再起動は不要で、車には何も送りません。アダプタを抜いた場合は挿し直してから、クラシックBluetoothはペアリングが残っているか、WiFiはパソコンがアダプタのネットワークにつながっているかを確認してください。再接続に失敗したら、アダプタを数秒抜いて挿し直し、もう一度再接続します。それでもだめなら、MCPサーバーを再起動します（Claude Desktopでは拡張機能をオフにしてからオンにします）。

### 結果を報告する

OS、アダプタの種類と型番、接続方法、実行した操作、エラーの文面を添えて[実機での動作報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)を作成してください。うまく動いた場合の報告も役立ちます。報告のあった環境は[動作報告のあった環境](./compatibility.md#日本語)に掲載します。車台番号、ナンバー、氏名・連絡先、認証情報、非公開ネットワークアドレスは事前に削除してください。
