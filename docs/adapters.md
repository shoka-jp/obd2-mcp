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
| **Bluetooth "Classic" (SPP)** | Yes | Pair it in the computer's Bluetooth settings first. Descriptions often say it supports Windows or Android. On Linux, pairing alone does not create a serial port; bind it with `rfcomm` as the [troubleshooting guide](./troubleshooting.md#bluetooth-adapters) describes (not tested with a real adapter). |
| **Bluetooth LE only** (often labeled "BLE" or "Bluetooth 4.0" and sold for iPhone) | **Experimental** | It does not appear as a serial port on the computer. Since v0.10.0, obd2-mcp can connect to it with an extra package, not yet tested with a real adapter ([details](#bluetooth-le-only-adapters-experimental)); the Claude Desktop extension cannot. Some adapters support both kinds of Bluetooth; check that the description also mentions Windows or Android. |
| **WiFi** | Yes | Your computer joins the adapter's own WiFi network, so the internet may stop working while connected. The address is often `192.168.0.10`, port `35000`; check the manual. |

Very cheap copies sometimes behave unreliably. If connecting keeps failing even with the ignition on, the adapter itself may be the cause.

### Bluetooth LE-only adapters (experimental)

Available since v0.10.0. **It has been checked with simulated Bluetooth devices only, not with a real adapter.** If you are buying an adapter, a USB, classic Bluetooth or WiFi one is still the safer choice.

1. Add the Bluetooth library [`@stoprocent/noble`](https://github.com/stoprocent/noble), which is not installed with obd2-mcp. Run this in your clone of this repository, then restart the server:
   - Windows and macOS: `npm install --no-save @stoprocent/noble`
   - Linux: `npm install --no-save @stoprocent/noble dbus-next`, both packages in one command. Also set the environment variable `NOBLE_BINDINGS=dbus` where you set `OBD2MCP_CONNECTION`, or in a terminal as in `NOBLE_BINDINGS=dbus obd2-mcp --check --ble`: the library then uses the system's Bluetooth service (BlueZ) and needs no extra rights.

   Every later `npm install` or `npm ci` in the clone removes these packages again, so repeat the command after it. For a global npm install of obd2-mcp, use `npm install -g` instead of `npm install --no-save`. If you start the release package with `npx` or `npm exec`, install nothing and add `--package=@stoprocent/noble` to that command instead, next to the `--package` that is already there (on Linux also `--package=dbus-next`). The Claude Desktop extension (`.mcpb`) cannot use the library yet.
2. Do not pair the adapter in the Bluetooth settings, and close phone apps that use it: a BLE adapter usually accepts one connection at a time.
3. Ask Claude to look for a Bluetooth LE adapter (`find_adapter` with `include_ble`), or run `obd2-mcp --check --ble`. It scans for a few seconds, contacts only devices named like an adapter (for example `IOS-Vlink` or `OBDII`) and asks each to identify itself (`ATZ`). Other devices nearby are not contacted.
4. The connection value looks like `ble:d2e2f3010203`. On macOS it is a longer ID that is different on every computer. A device name is not accepted, because a neighbor's adapter can have the same name.

Only four common serial layouts are recognized (services `18F0`, `FFF0`, `FFE0` and Nordic UART); any other device is disconnected without sending it anything, and the error lists its services. If something fails, see [troubleshooting](./troubleshooting.md#bluetooth-le-adapters-experimental).

### Where to plug it in

The OBD-II port is a 16-pin socket, usually **under the dashboard on the driver's side**, within reach of the steering wheel; sometimes it is behind a small cover. The car's owner's manual shows the exact place.

### Before and after

- Park safely. Turn the **ignition on** (the engine can stay off, or idle outdoors).
- Do not drive with a cable or adapter in the way of the pedals.
- **Unplug the adapter when you are done.** Many adapters draw power all the time and can drain the battery if left in for days.

### Then connect

With obd2-mcp v0.6.0 or later, ask Claude: *"Connect to my car's adapter."* It finds a USB or Bluetooth adapter and connects after asking you. For a WiFi adapter, join its network first; Claude then tries the usual address or the one you read from the manual. If something fails, Claude explains the next step, and the [troubleshooting guide](./troubleshooting.md) has more.

## 日本語

### 使えるアダプタ

obd2-mcpは、広く出回っている安価な **ELM327互換** アダプタに対応しています。商品説明に「ELM327」とあるか確認してください。次に大事なのは、**パソコンとのつなぎ方**です。

| つなぎ方 | パソコンのobd2-mcpで使えるか | 注意点 |
|---|---|---|
| **USBケーブル** | 使えます | いちばん簡単です。アダプタのUSBチップ（CH340、FTDI、PL2303、CP210xなど）のドライバーが必要な場合がありますが、Windowsでは多くが自動で入ります。 |
| **Bluetooth（クラシック、SPP）** | 使えます | 先にパソコンのBluetooth設定でペアリングします。商品説明に「Windows対応」「Android対応」とあることが多いです。Linuxではペアリングだけではシリアルポートが作られないため、[トラブルシューティング](./troubleshooting.md#bluetoothアダプタ)の手順で `rfcomm` を使って割り当てます（実機では未検証）。 |
| **Bluetooth LEのみ**（「BLE」「Bluetooth 4.0」と書かれ、iPhone向けとして売られていることが多い） | **実験的** | パソコンにシリアルポートとして現れません。v0.10.0からは追加パッケージを入れると接続できますが、実際のアダプタでは未検証です（[詳細](#bluetooth-le専用アダプタ実験的)）。Claude Desktop拡張機能では使えません。両方のBluetoothに対応した製品もあるので、商品説明にWindowsやAndroid対応ともあるか確認してください。 |
| **WiFi** | 使えます | パソコンをアダプタ自身のWiFiにつなぐため、接続中はインターネットが使えなくなることがあります。アドレスは `192.168.0.10`、ポート `35000` が多いですが、説明書で確認してください。 |

極端に安いコピー品は動作が不安定なことがあります。イグニッションをONにしても接続に失敗し続ける場合は、アダプタ自体が原因の可能性もあります。

### Bluetooth LE専用アダプタ（実験的）

v0.10.0からの機能です。**模擬のBluetooth機器だけで確認しており、実際のアダプタでは未検証です。** これからアダプタを買う場合は、USB・クラシックBluetooth・WiFiのほうが確実です。

1. obd2-mcpには含まれないBluetoothライブラリ [`@stoprocent/noble`](https://github.com/stoprocent/noble) を追加します。このリポジトリのクローン内で次のコマンドを実行し、サーバーを再起動します。
   - Windows・macOS: `npm install --no-save @stoprocent/noble`
   - Linux: `npm install --no-save @stoprocent/noble dbus-next`（2つのパッケージを1回のコマンドで入れます）。さらに、`OBD2MCP_CONNECTION` と同じ場所で環境変数 `NOBLE_BINDINGS=dbus` を設定します（ターミナルでは `NOBLE_BINDINGS=dbus obd2-mcp --check --ble` のように指定します）。ライブラリがOSのBluetoothサービス（BlueZ）を使うようになり、追加の権限は不要です。

   あとからクローン内で `npm install` や `npm ci` を実行すると、これらのパッケージは消えます。そのたびに同じコマンドを実行してください。obd2-mcpをnpmでグローバルに入れた場合は、`npm install --no-save` の代わりに `npm install -g` を使います。リリースパッケージを `npx` や `npm exec` で起動している場合は、何も入れずに、そのコマンドの `--package` の隣に `--package=@stoprocent/noble` を加えます（Linuxでは `--package=dbus-next` も）。Claude Desktop拡張機能（`.mcpb`）では、このライブラリをまだ使えません。
2. Bluetooth設定ではアダプタをペアリングしないでください。アダプタを使うスマホアプリは閉じてください。BLEアダプタの多くは、同時に1台としか接続できません。
3. Claudeに「Bluetooth LEのアダプタを探して」と頼むか（`find_adapter` の `include_ble`）、`obd2-mcp --check --ble` を実行します。数秒間スキャンし、`IOS-Vlink` や `OBDII` などアダプタらしい名前の機器にだけ接続して、識別コマンド（`ATZ`）を送ります。近くのほかの機器には接続しません。
4. 接続値は `ble:d2e2f3010203` のような形です。macOSではもっと長いIDで、パソコンごとに異なります。近所のアダプタが同じ名前の場合があるため、機器名は指定できません。

対応する通信の構成は、よく使われる4種類（サービス `18F0`・`FFF0`・`FFE0`・Nordic UART）だけです。それ以外の機器には何も送らずに切断し、エラーにその機器のサービスを表示します。うまくいかないときは[トラブルシューティング](./troubleshooting.md#bluetooth-leアダプタ実験的)を参照してください。

### 差し込む場所

OBD-IIポートは16ピンのコネクタで、多くは**運転席側のダッシュボード下**、ハンドルの近くにあります。小さなカバーの裏にあることもあります。正確な場所は車の取扱説明書で確認できます。

### 使う前と使ったあと

- 安全な場所に停車し、**イグニッションをON**にします（エンジンは止めたまま、または屋外でアイドリング）。
- ケーブルやアダプタがペダルの邪魔になる状態で運転しないでください。
- **使い終わったらアダプタを抜きます。** 常に電気を使うアダプタが多く、何日も挿したままだとバッテリーが上がることがあります。

### つなぐ

obd2-mcp v0.6.0以降では、Claudeに「車のアダプタにつないで」と頼むだけです。USB・Bluetoothのアダプタを探し、確認のうえ接続します。WiFiアダプタの場合は先にそのWiFiにつなぐと、Claudeが一般的なアドレスか、説明書に書かれたアドレスで接続を試します。うまくいかないときはClaudeが次の手順を説明します。詳しくは[トラブルシューティング](./troubleshooting.md#日本語)を参照してください。
