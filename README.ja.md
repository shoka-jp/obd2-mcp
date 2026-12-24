# obd2-mcp

[English](./README.md) | **日本語** | [Español (guías rápidas)](./docs/README.es.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Mock and package checks](https://github.com/shoka-jp/obd2-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shoka-jp/obd2-mcp/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/shoka-jp/obd2-mcp)](https://github.com/shoka-jp/obd2-mcp/releases/latest)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-io.github.shoka--jp%2Fobd2--mcp-4b7bec)](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.shoka-jp/obd2-mcp)
[![Claude Desktop拡張機能](https://img.shields.io/badge/Claude_Desktop-1%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB%E3%81%AE%E6%8B%A1%E5%BC%B5%E6%A9%9F%E8%83%BD_%28.mcpb%29-d97757)](https://github.com/shoka-jp/obd2-mcp/releases/latest)

**Claudeが、あなたの車のデータを直接読めるように。** obd2-mcpは無料のMCPサーバー（AIアプリに機能を加えるプログラム）です。車の診断用コネクタ（OBD-II）に挿した安価なELM327アダプタを通じて、故障コード、故障したときの記録（フリーズフレーム）、センサーの現在値、車の自己診断の進み具合と結果（レディネスモニターなど）、車台番号（VIN）を読み取ります。

Claudeに「エンジン警告灯が点いたのはなぜ？」と聞くと、実際の故障コードを、消える前に車から読み取り、原因を推論します。中古車を買う前の確認、車検前の警告灯・故障コードの確認（合否の判定ではありません）、修理後の確認、整備工場に渡すレポートの作成にも使えます。

**既定は読み取りのみ。** 最初は模擬車両で動きます。ツールは車両から読み取るだけで、任意のコマンドを送るツールはありません。唯一車の状態を変えるコード消去は、自分で有効にして確認画面で承認しない限り、実車では使えません（[安全設計とスコープ](#安全設計とスコープ)）。

**実車での動作は、まだ確認できていません。** このプロジェクトのテストは、模擬の車とアダプタだけで行っています。実車での報告は[動作報告のあった環境](./docs/compatibility.md#日本語)に載せています。

![3ステップ：Claude Desktop拡張またはnpxでインストール、check_engine_lightプロンプトで模擬車両を試す、アダプタを挿してイグニッションをONにし、Claudeに接続を頼む。最初は模擬データで、既定は読み取りのみ、実車のコード消去は無効です。](docs/images/get-started-ja.svg)

### 必要なもの

- **車のそばに持って行けるパソコン。** [Claude Desktop](https://claude.ai/download)（Claudeのパソコン用アプリ）とClaudeのアカウントも必要です。スマートフォンだけでは使えません。Claudeはネットがないと動かないため、車のそばでは、スマートフォンのテザリングなどでパソコンをネットにつなぎます。
- **ELM327アダプタ。** USBかクラシックBluetoothのものを選びます。iPhone用のもの（Bluetooth LEのみの製品）は、Claude Desktopの拡張機能では使えません。
- **応答する車。** 多くの電気自動車、一部の最新の車、一部の古い車は応答しません。

アダプタを買う前に、[使えるアダプタと車](./docs/adapters.md#日本語)を確認してください。

### インストール

- **Claude Desktop：** [最新リリース](https://github.com/shoka-jp/obd2-mcp/releases/latest)から `obd2-mcp-0.10.0.mcpb` をダウンロードして開きます（[詳しく](#claude-desktop拡張機能としてインストール)）。
- **Claude Code：** `claude mcp add obd2 -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp`（[Windowsの場合、ほかのMCPクライアント](#gitもビルドも使わない方法)）

最初は模擬車両（暖機済みでアイドリング中、P0420を記録したセダン）につながるので、アダプタを買う前にすべて試せます。「模擬車両の故障コードを読んで、お金をかける前に確認すべきことを教えて」と聞いてみてください。実車では、アダプタを挿してイグニッションをONにし、Claudeに接続を頼みます（[方法](#実車への接続)）。

### Claudeを使わずに、ターミナルで試す

AIクライアントも車も不要です。Node.js 22または24とnpmを用意し、次を実行します。

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz -- obd2-mcp --demo --summary --lang ja
```

[v0.10.0リリース](https://github.com/shoka-jp/obd2-mcp/releases/tag/v0.10.0)に添付したパッケージを取得し（Gitやビルドは不要）、模擬車両の要約を表示します。記録コードは `P0420`、警告灯は点灯、エンジン回転数は約740 rpmです。ツールの応答全体を見る場合は `--summary --lang ja` を外します（[応答の例](./docs/demo-results.md)）。[車なしで試せるモック体験ガイド](./docs/try-mock.md#日本語)もあります。

## 始め方を選ぶ

| やりたいこと | 始め方 | 必要なもの |
|---|---|---|
| AIクライアントも車もなしで、どんな結果が出るか見る | 上のデモコマンド | Node.js 22または24 |
| Claude Desktopで使う | [`.mcpb` 拡張機能をインストール](#claude-desktop拡張機能としてインストール) | Claude Desktop |
| Claude Codeなど他のMCPクライアントで使う | [`npx` でリリースパッケージを登録](#gitもビルドも使わない方法) | Node.js 22または24 |
| 中古車を買う前に確認する | [家で準備し、当日に `used_car_check` プロンプトを使う](./docs/used-car-check.md#日本語) | [パソコンとアダプタ](#必要なもの)、売り手の了承 |
| 自分の車のデータを読む | アダプタを挿してClaudeに「つないで」と頼む（[手順](#実車への接続)）。困ったら[トラブルシューティング](./docs/troubleshooting.md#日本語) | [パソコンとアダプタ](#必要なもの) |
| コードを変更する・開発に参加する | [ソースからビルド](#ソースからビルドする方法)と[貢献ガイド](./CONTRIBUTING.md#日本語) | GitとNode.js |

どの方法も最初は模擬車両で動くので、車につなぐ前に設定を確認できます。MCPクライアントでは、`check_engine_light` などの[ガイド付きプロンプト](#ガイド付きプロンプト)から始めると簡単です。Claudeはまず実車への接続を勧めるので、練習するときは模擬車両を使いたいと伝えてください。

**OBD-IIのMCPサーバーを比べている方へ：** [OBD-IIのMCPサーバーの選び方](./docs/alternatives.md#日本語)に、obd2-mcpが向いている場合と、ほかのプロジェクトのほうが合う場合を率直にまとめています。

## Claude Desktop：拡張機能としてインストール

各[GitHubリリース](https://github.com/shoka-jp/obd2-mcp/releases/latest)には、Claude Desktop用の拡張機能 `obd2-mcp-<バージョン>.mcpb` を添付します。Git・ビルド・JSONの編集は不要です。

1. リリースから `.mcpb` ファイルをダウンロードします。
2. Claude Desktopで開き（ダブルクリック、または **設定 → 拡張機能** からインストール）、インストールを確定します。
3. 「模擬車両の故障コードを読んで、お金をかける前に確認すべきことを教えて」と聞いてみてください。最初は模擬車両で動きます。

**実車のアダプタを使うときは、頼むだけです**（[車のそばでの手順](#実車への接続)）。接続はClaude Desktopを再起動するまで有効で、再起動すると模擬車両に戻ります。固定したいときは、拡張機能の設定で **Adapter connection** をClaudeが示した値（例：`serial:COM3`、`tcp:192.168.0.10:35000`）にします。拡張機能には依存パッケージと、Windows・macOS・Linux用のシリアル通信部品を同梱しています。リリース時の確認はLinux上の模擬車両で行っており、Windows・macOSへのインストールと実アダプタでの動作は未検証です。

## ほかのMCPクライアントで使う・ソースからビルドする

### Gitもビルドも使わない方法

Node.js 22または24とnpmがあれば、MCPクライアントからv0.10.0のリリースパッケージを直接起動できます。先にこのページ冒頭のデモコマンドを1回実行してください。パッケージがnpmのキャッシュに保存され、クライアントの初回起動でダウンロードを待たずに済みます（Windowsでの確認では約40秒かかりました）。

**Claude Code:**

```bash
claude mcp add obd2 -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp
```

Windows（WSLではない環境）では `npx` の前に `cmd /c` を付けます。

**拡張機能を使わないClaude Desktop**（`claude_desktop_config.json`）:

```json
{
  "mcpServers": {
    "obd2": {
      "command": "npx",
      "args": ["-y", "--package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz", "obd2-mcp"]
    }
  }
}
```

このファイルは、Claude Desktopの **Settings > Developer > Edit Config**（英語表示での名称。表示言語によって異なります）から開けます。場所は、macOSでは `~/Library/Application Support/Claude/claude_desktop_config.json`、Windowsでは `%APPDATA%\Claude\claude_desktop_config.json` です。保存したら、Claude Desktopを完全に終了してから起動し直してください。サーバーは起動時にだけ読み込まれます。それでもサーバーが起動しない、ツールが表示されないときは、[トラブルシューティングのClaude Desktopの節](./docs/troubleshooting.md#claude-desktopでサーバーが起動しないツールが表示されない)を参照してください。

Windowsでは `"command": "cmd"` とし、`args` の先頭に `"/c", "npx"` を加えます。Claude Desktopが `npx` を見つけられない場合は、フルパス（macOS/Linuxは `which npx`、Windowsは `where npx` で確認）を指定してください。実車のアダプタを使う場合は `"env": {"OBD2MCP_CONNECTION": "serial:COM3"}` を追加します（[実車への接続](#実車への接続)を参照）。URLはv0.10.0を指しているため、更新するときはURLを変更してください。

**Codex CLI:**

```bash
codex mcp add obd2 -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.10.0/obd2-mcp-0.10.0.tgz obd2-mcp
```

サーバーが `~/.codex/config.toml` に登録されます。実車のアダプタを使う場合は、`--` の前に `--env OBD2MCP_CONNECTION=serial:COM3` を付けます。

**Gemini CLI**（`~/.gemini/settings.json`、またはプロジェクト内の `.gemini/settings.json`）: 上のClaude Desktopと同じ `mcpServers` の内容を追加します（実車のアダプタを使う場合の `env` も同じです）。

**VS Code（GitHub Copilot）**（`~/.copilot/mcp-config.json`、またはワークスペース直下の `.mcp.json`）: 上のClaude Desktopと同じ `mcpServers` の内容を追加し、`"obd2"` の中に `"type": "stdio"` と `"tools": ["*"]` を加えます。`["*"]` はサーバーの全ツールを使えるようにする指定で、ツール名を並べれば絞り込めます。以前の `.vscode/mcp.json`（最上位が `servers`）は、VS Codeのドキュメントで非推奨の形式とされているため、ここでは扱いません。

Codex CLI・Gemini CLI・VS Codeの設定は、2026-12-02時点の各プロジェクトのソースコードとドキュメントに基づいています。このプロジェクトでは、いずれのクライアントでもobd2-mcpを動かして確認していません。動いた・動かなかったの[報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=first-experience.yml)を歓迎します。

### ソースからビルドする方法

Git、Node.js、npmを用意し、次を実行します。

```bash
git clone https://github.com/shoka-jp/obd2-mcp.git
cd obd2-mcp
npm ci
npm run build
node -p "require('node:path').resolve('dist/index.js')"
```

以下の `/absolute/path/to/obd2-mcp/dist/index.js` は最後のコマンドで表示された実際の絶対パスに置き換えてください。WindowsのJSON設定では区切り文字に `/` を使用できます。

**Claude Code:**

```bash
claude mcp add obd2 -- node "/absolute/path/to/obd2-mcp/dist/index.js"
```

**Claude Desktop**(`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "obd2": {
      "command": "node",
      "args": ["/absolute/path/to/obd2-mcp/dist/index.js"]
    }
  }
}
```

そして聞いてみてください:「模擬車両の故障コードを読んで、お金を使う前に確認すべきことを教えて」

### 別のモックシナリオを試す

MCPクライアントの設定で `OBD2MCP_CONNECTION=mock` と合わせて `OBD2MCP_MOCK_SCENARIO` を指定できます。`catalyst`（既定、P0420）、`healthy`（コードなし）、`misfire`（P0301。2バンクのエンジンで、バンク2のO2センサー `o2_b2s1_voltage`（上流）と `o2_b2s2_voltage`（下流）を読めます）、`lean`（P0171と高めのバンク1燃料補正、上流は広域O2センサー）、`evap`（P0456 蒸発ガス系の微小リーク。この車は `evap_vapor_pressure` にも応答し、わずかな負圧を返します。この値だけではリークの有無は分かりません）、`cleared`（最近コードを消した車：記録済みコードなし・警告灯消灯だが、消去しても残るP0420と未完了のモニターが3つ。`used_car_check` プロンプトで試せます）、`partial`（P0128・水温72℃・一部センサー非対応・フリーズフレームなし）、`diesel`（P2463 粒子状物質フィルターのすす堆積と、ディーゼル用のレディネスモニター）から選べます。いずれも学習用の模擬データで、実車の故障診断や車両プロファイルを保証するものではありません。未対応のシナリオ名では起動を停止します。実車接続時にはこの設定を使用しません。

たとえばClaude Codeに別のモックサーバーを登録します。

```bash
claude mcp add obd2-lean --env OBD2MCP_CONNECTION=mock --env OBD2MCP_MOCK_SCENARIO=lean -- node "/absolute/path/to/obd2-mcp/dist/index.js"
```

設定変更後はサーバーを再起動してください。モックの状態はサーバーごとに独立しています。モックの消去はレディネスをリセットします（消去しても残るコードは実車と同じく残ります）。実車には影響しません。

MCPクライアントなしでシナリオを確認するには、デモのコマンドに `--scenario` を付けます。例：`obd2-mcp --demo --summary --lang ja --scenario cleared`

何を聞けばよいか迷ったら、モックの手順書に[シナリオごとの質問例](./docs/try-mock.md#シナリオごとの質問例)があります。

## 実車への接続

ELM327互換のアダプタ（[使えるアダプタと車](./docs/adapters.md#日本語)）と、車のそばに持って行けるパソコンが必要です。Claudeはインターネットがないと動かないため、スマートフォンのテザリングなどで、車のそばでもパソコンをネットにつないでおきます。対応状況は車種・販売地域・通信規格・アダプタ・接続方式によって異なり、このプロジェクトでは実車とアダプタの組み合わせをまだ検証していません。

1. **停車して**、アダプタを車のOBD-IIポートに挿し、イグニッションをONにします。
2. **USB：** ケーブルをパソコンにつなぎます。**クラシックBluetooth：** ここで、パソコンのBluetooth設定からペアリングします。アダプタは車から電気をもらって動くため、家ではパソコンから見つかりません。**WiFiとBluetooth LE** には制限があります。出かける前に[アダプタの選び方](./docs/adapters.md#日本語)を読んでください。
3. **「車のアダプタにつないで」と頼みます。** ポート名の入力や再起動は不要です。アダプタが応答しても、車が応答するとは限りません。まず、故障コードなど読み取りだけの確認から始めてください。

**このとき行われること：** `find_adapter` は、アダプタらしいポート（既知のUSBシリアル変換チップやBluetoothのシリアルポート）と、WiFiアダプタのネットワークにつないだ場合はよく使われる初期アドレスだけに識別コマンド（`ATZ`）を送り、車両には何も送りません。そのあとClaudeがあなたに確認し、`use_adapter` がアダプタの応答を確かめてから、このセッションの接続先を切り替えます。安全のため、`use_adapter` が受け付けるのはシリアルポート名、Bluetooth LEの機器ID、家庭内ネットワークのWiFiアドレスだけで、コード消去は、自分で有効にしていない限り無効のままです。

接続先を固定するときは、環境変数またはCLIフラグで指定します:

| アダプタ | 設定 |
|---|---|
| USB / Bluetooth(シリアル) | `OBD2MCP_CONNECTION=serial:COM3`(Windows)/ `serial:/dev/ttyUSB0`(Linux)/ `serial:/dev/tty.usbserial-XXXX`(macOS) |
| LinuxでのBluetooth | `OBD2MCP_CONNECTION=serial:/dev/rfcomm0`（アダプタをペアリングし、`rfcomm` で割り当てたあと。[手順](./docs/troubleshooting.md#bluetoothアダプタ)） |
| WiFi | `OBD2MCP_CONNECTION=tcp:192.168.0.10:35000` |
| Bluetooth LE専用（実験的、v0.10.0以降、拡張機能では使えません） | `OBD2MCP_CONNECTION=ble:<ID>`（追加パッケージが必要。[手順](./docs/adapters.md#bluetooth-le専用アダプタ実験的)） |
| モック(デフォルト) | `OBD2MCP_CONNECTION=mock` |

**シリアルポート名を調べる：** MCPクライアントで `list_serial_ports` を実行するか、ターミナルで `node dist/index.js --list-ports` を実行します。OSが認識しているポートと、そのまま使える `serial:` の設定値を一覧表示します。ポートを開いたり車両と通信したりはしません。どれがアダプタか分からない場合は、アダプタを抜く（またはペアリングを解除する）前後で一覧を比べてください。既知のUSBシリアルチップ（FTDI・CH340・PL2303・CP210x）の表示は目安で、OBD-IIアダプタであることの証明ではありません。一覧表示には任意依存の `serialport` が必要です。WiFiアダプタは表示されません。

**単位：** 回答と読みやすいレポートは既定でメートル法です。`OBD2MCP_UNITS=imperial`（Claude Desktopでは「Units」を `imperial`）にすると°F・mph・マイル・psiで表示します（Pa単位の小さな圧力であるEVAPの蒸気圧は水柱インチ、inH2O）。ツールのデータ自体はメートル法のままなので、レポートや比較の一貫性は保たれます。

シリアルのボーレートは既定38400。必要なら`OBD2MCP_BAUD=115200`で変更します。

接続先・ポート番号・ボーレートの形式が正しくない場合は、該当する設定名を示して起動を中止します。IPv6アドレスは `tcp:[fe80::1]:35000` のように角括弧で囲んで指定します。

WiFiアダプターに10秒以内に接続できない場合はタイムアウトのエラーを返します。PCがアダプターのネットワークに接続されているか確認し、Claudeに再接続を頼んでください（`reconnect` ツール。再起動は不要です）。

ポート・ペアリング・権限・車両の応答で困ったときは、[接続のトラブルシューティング](./docs/troubleshooting.md#日本語)を参照してください。

**実車で試しましたか？** 動いた場合も動かなかった場合も、[動作報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)をお願いします。報告は[動作報告のあった環境](./docs/compatibility.md#日本語)に掲載します（現時点でプロジェクトとして検証済みの環境はありません）。

**かんたん互換性チェック：** アダプタを挿してイグニッションをONにし、`obd2-mcp --check` を実行します（リリースパッケージなら `npm exec --yes --package=<リリースの.tgzのURL> -- obd2-mcp --check`。WiFiアダプタは `--wifi`、接続先を指定するなら `--connection serial:COM3` を追加）。アダプタを探し、読み取り専用の確認を1つずつ行い、報告に貼り付けられる要約（アダプタ、通信方式、電圧、手順ごとの結果）を表示します。車台番号、ポート名、アドレスは含みません。

実車接続でのClaude Code登録例:

```bash
claude mcp add obd2 --env OBD2MCP_CONNECTION=serial:COM3 -- node "/absolute/path/to/obd2-mcp/dist/index.js"
```

## ガイド付きプロンプト

何を聞けばよいか分からないときは、用意された6つのプロンプトを使えます。Claude Desktopでは添付（＋）メニューのサーバー名の下に表示され、Claude Codeでは `/mcp__obd2__check_engine_light` のようなスラッシュコマンドとして使えます。

| プロンプト | 内容 |
|---|---|
| `check_engine_light` | 整備相談レポートを取得し、各故障コードを平易に説明します。フリーズフレームと現在値を分け、整備工場へ行く前に確認できる安価な点検を挙げます。症状と返答言語（例：日本語）を任意で指定できます。 |
| `workshop_handover` | 整備士に渡すレポートを作り、その前に短いメモを付けます。メモに書くのは、あなたの言葉、読み取れなかったもの、整備工場への質問です。車台番号や個人情報は含めません。 |
| `inspection_check` | 排出ガス検査の前や、修理・バッテリー交換のあとに使います。警告灯、故障コード、消去しても残るコード、レディネスモニターを読み、検査を受ける国の一般的な基準（米国と日本）を、合否の判定ではなく目安として説明し、モニターが未完了のときの対処を案内します。日本の車検のOBD検査は、このツールでは読めないメーカー定義の故障コード（特定DTC）を使うことも伝えます。コードの消去は提案しません。年式・燃料・地域と返答言語を任意で指定できます。 |
| `after_repair_check` | 修理や部品交換のあとに使います。故障コード、消去しても残るコード、レディネスモニターを読み、修理前のレポートがあれば比べ（`compare_diagnostic_reports`）、故障が再び検出されていないか、消去しても残るコードが残っているのは「修理失敗」ではなく「まだ確認されていない」ことを意味する理由、確認に必要な走行を説明します。整備工場の作業の良し悪しは判断しません。修理内容と返答言語を任意で指定できます。 |
| `used_car_check` | 購入を検討している中古車向けです。売り手の了承を得たうえで、故障コード・消去しても残るコード（`read_permanent_dtcs`）・レディネスモニターを読み、最近コードを消した可能性を「証拠」ではなく「確認すべき質問」として示し、試乗後の再確認を提案し、売り手への質問と購入前点検で見てもらう点をまとめます。売り手の説明と返答言語を任意で指定できます。[使い方](docs/used-car-check.md#日本語) |
| `connect_adapter` | `find_adapter` でUSB・Bluetooth・WiFiアダプタを探し、確認のうえ `use_adapter` で接続して動作を確かめ、設定を保存する方法を案内します。ポート名を尋ねないなど、ITに詳しくない人向けの流れです。 |

サーバーは接続時にも使い方の指示を送るため、プロンプトを使わなくても、Claudeは、模擬データであることの明示、模擬車両を読む前に接続を勧めること、コードを消去しないことを把握できます。プロンプトはClaudeへの指示文で、車両へのアクセスは読み取り専用のツールを通じて行います。コードを消去しない、車台番号を要求しない、模擬データや未取得の値を明示する、と指示しています。

## 整備相談レポート

「整備工場に渡すレポートを作って」と頼むか、`workshop_handover` プロンプトを使います。`read_diagnostic_report` が、故障コード（記録・保留・消去しても残るコード）、フリーズフレーム、ライブセンサー、レディネスを取得時刻付きで集めます。`format_diagnostic_report` は、それを印刷や送信に使える読みやすい形（日本語か英語）にします。`obd2://report/latest.ja.md` として添付することもできます。

読み取れなかった項目は、`null` かエラーとしてそのまま残します。センサーは順番に読むため、同じ瞬間の値とは限りません。車台番号、接続先のポートやアドレスは含まず、コードも消去しません。それでも、アダプタのエラー文に機器の情報が入ることがあるため、渡す前に内容を確認してください。整備工場に相談するための記録であり、故障の診断ではありません。

**関連するセンサー。** 次の表のコードが記録・保留・消去しても残るコードのどれかにあるときは、関連するセンサーも読み取り、車が応答したものだけを残します（応答しない車も多くあります）。追加したセンサーと、1回の値では分からないことは、`added_for_codes` と読みやすい形のレポートに書かれます。

| あるコード | 追加で読むセンサー |
|---|---|
| 燃料圧力（`P0087`〜`P0094`、`P0190`〜`P0194`） | `fuel_pressure`、`fuel_rail_pressure`、`fuel_rail_abs_pressure` |
| エアフローセンサー（`P0100`〜`P0104`） | `intake_map`、`baro` |
| 吸気温センサー（`P0110`〜`P0114`） | `ambient_temp` |
| スロットル・アクセルペダルの位置センサー（`P0120`〜`P0124`、`P0220`〜`P0229`） | `relative_throttle`、`throttle_b`、`accelerator_pedal`、`accelerator_pedal_e` |
| 水温の上がり方・サーモスタット（`P0125`、`P0126`、`P0128`） | `run_time`、`ambient_temp` |
| 触媒の前のO2センサー、バンク1（`P0130`〜`P0135`） | `o2_b1s1_voltage`、`o2_b1s1_lambda`、`o2_b1s1_lambda_pid34` |
| 同じく、バンク2（`P0150`〜`P0155`） | `o2_b2s1_voltage` か `o2_b2s1_voltage_pid16` ※ |
| 触媒の後のO2センサー、バンク1（`P0136`〜`P0141`） | `o2_b1s2_voltage` |
| 同じく、バンク2（`P0156`〜`P0161`） | `o2_b2s2_voltage` か `o2_b2s2_voltage_pid17` ※ |
| 混合気が薄い・濃い、バンク1（`P0171`、`P0172`） | `stft_b2`、`ltft_b2`、`o2_b1s1_lambda`、`o2_b1s1_lambda_pid34` |
| 混合気が薄い・濃い、バンク2（`P0174`、`P0175`）、失火（`P0300`〜`P0312`） | `stft_b2`、`ltft_b2` |
| 排気再循環、EGR（`P0400`〜`P0409`） | `commanded_egr`、`egr_error` |
| 触媒の効率、バンク1（`P0420`〜`P0424`） | `o2_b1s1_voltage`、`o2_b1s2_voltage`、`catalyst_temp_b1s1`、`catalyst_temp_b1s2` |
| 触媒の効率、バンク2（`P0430`〜`P0434`） | `o2_b2s1_voltage`、`o2_b2s2_voltage` か `o2_b2s1_voltage_pid16`、`o2_b2s2_voltage_pid17` ※。`catalyst_temp_b2s1`、`catalyst_temp_b2s2` |
| 蒸発ガス系統、EVAP（`P0440`〜`P0459`） | `evap_purge`、`evap_vapor_pressure` |

※ どちらの名前になるかは、車がO2センサーに番号を付ける方法で決まります。レポートは先にそれを確認し（PID 13か1D）、応答がなければどちらも読みません。

**1回の値だけでは、部品の良否は分かりません。** 確かめようとして、高温の排気系に触ったり、圧力のかかった燃料配管を緩めたり、走行中にペダルを操作したりしないでください。

ライブセンサーを自分で選ぶときは、`{"pids":["rpm","coolant_temp"]}` のように名前を指定します。指定したものだけを読み、分からない名前は、そのセンサーだけがエラーになります。名前を指定しないか、空の一覧を渡すと、既定の項目を読みます。

**何が変わったかを見る：** 試乗や修理のあとにもう一度レポートを集め、「前のレポートと比べて」と頼みます。`compare_diagnostic_reports` が、増えた・消えたコード、警告灯、完了した・リセットされたレディネスモニター、ライブ値の並びを示し、間にコードが消去された兆候を指摘します（[模擬車両で試す](./docs/try-mock.md#2つのレポートを比べる)）。日をまたいで比べるときは、**レポート履歴フォルダ**を設定します（Claude Desktopは拡張機能の設定の「Report history folder」、ほかのクライアントは `OBD2MCP_REPORT_DIR`）。実車のレポートがそこにJSONで保存され、再起動後も最新10件が読み込まれます。フォルダを設定しない場合は、`obd2://report/latest` を保存しておけば、あとでClaudeが `earlier_report_json` としてツールに渡せます。

## 対応するライブセンサーの確認

センサーを選ぶ前に、MCPクライアントで `read_supported_pids` を実行できます。`0100` から順に、後続の対応表があることを示すビットを確認しながら、車が示す範囲まで（走行距離を含む `01A0` まで）Mode 01の対応情報を読み取ります。返された `supported_sensor_names` を、`read_live_data` や `read_diagnostic_report` の `pids` に指定できます。

センサーごとに `supported`（車両が対応を通知）、`not_advertised`（対応ビットまたは後続の対応表の通知なし）、`unknown`（必要な応答を取得できず不明）を区別します。途中で失敗した場合は `complete: false` とツールエラーを返し、それまでの結果と失敗したリクエストを残します。`NO DATA`・不足した応答・曖昧な応答を「非対応」の証拠として扱いません。呼び出しごとに再取得し、センサー値の読み取り・VIN取得・コード消去は行いません。

次の読み取りに渡すのは、**1件以上**の対応センサー名にしてください。`pids: []` は引き続き既定の項目を取得します。対応の通知は値の取得成功を保証せず、`complete` は上記のPID範囲だけを指します。モックとプロトコルのテストによる検証であり、実車・アダプターとの互換性は未検証です。

プロトコルの参考資料：[ELM327データシートの「Talking to the Vehicle」](https://elmelectronics.com/wp-content/uploads/2020/05/ELM327DSL.pdf)、[python-OBDのコマンド表](https://python-obd.readthedocs.io/en/latest/Command%20Tables/)。

## ツール一覧

| ツール | 内容 |
|---|---|
| `read_supported_pids` | ライブセンサーの対応通知を確認。不明や途中の取得失敗を保持。エンジン以外の制御ユニットだけが対応するセンサー（ハイブリッドバッテリーなど）は、そのユニットのアドレスとともに示します |
| `read_diagnostic_report` | 5種類の読み取り結果（故障コード、消去しても残るコード、フリーズフレーム、ライブデータ、レディネス）を取得時刻・未取得項目・エラー付きでまとめる整備相談用レポート。ライブセンサーを選択可能 |
| `read_dtcs` | 記録済み・保留中の故障コード、警告灯の状態、コード数。複数の制御ユニット（エンジンと変速機など）が応答する車では、すべてのユニットのコードを一覧に含め、どのユニットのコードかを `modules` に示します。アダプターがデータを返さない場合、該当する一覧は `null`（未確認）です。ただし、古い車はコードがないと、記録済みコードの要求に応答しないことがあります。そのような車の状態の応答で、件数が0かつ警告灯が消灯なら、一覧を空とし、その根拠を `stored_dtcs_note` に示します。車が数えている件数より少ない記録済みコードしか送られてこない場合は、`stored_dtcs` を `null` とし、受け取ったコードを不完全な一覧として `stored_dtcs_incomplete` に示します。`code_info` では、各コードの系統と、意味を定めているのがSAE（全メーカー共通）かメーカーかを示します。SAEが定めるコードのうちよく知られた範囲では、その範囲が属する分野 `area`（例: `ignition system or misfire`＝点火系または失火。英語表記）も示します。これはコード群の分類で、個々のコードの意味ではありません。 |
| `read_permanent_dtcs` | 消去しても残る故障コード（Mode 0A）。修理が確認されるまで残るため、最近コードを消したかどうかの手がかりになります（中古車の確認など）。非対応の車（2010年頃より前に多い）では `null` で、「コードなし」の確認ではありません。 |
| `read_freeze_frame` | フリーズフレームを記録させたDTCと、その瞬間のエンジン状態 |
| `read_live_data` | ライブセンサー:回転数、水温、燃料補正、MAF、O2電圧、広域O2センサーの実測空燃比、EVAPパージ、目標空燃比、燃料消費率、コード消去後の経過時間、エンジントルク、エタノール比率、ハイブリッドバッテリーなど(63 PID)。バンク2のO2センサー（上流の `o2_b2s1_voltage`・`o2_b2s1_lambda`、下流の `o2_b2s2_voltage` と、その `_pid16` / `_pid26` / `_pid17` 版、広域センサーが電流を返す車向けの `o2_b2s1_lambda_pid38` / `_pid36`）は、車がO2センサーの番号の付け方を答えたときだけ読み取ります。番号の付け方に合わない名前は、別のセンサーの値を返さずにエラーにします。吸入空気量・吸気管圧力・空燃比（λ）に独自の目盛り（PID 50・4F）を使う車では、それに合わせて換算し、目盛りを読み取れなければ値を返しません。冷却水温・吸気温・吸入空気量を通常のPIDで返さない新しい車では、新しいPID（67・68・66）から読み取ります。`speed`・`coolant`・`水温` のような別名やPIDコード（`010C`）も使え、分からない名前には候補を示します |
| `watch_live_data` | 停車中に最大4つのライブセンサーを5〜30秒間くり返し読み、値の変化を見ます（暖機中の水温や、アイドリング回転の安定など）。時刻付きの記録と、センサーごとの最小・最大・最初・最後の値を返します。対応していないセンサーは `null` のままです。読み取り専用です。 |
| `read_readiness` | レディネスモニタの完了状態(検査に通る状態かの判定材料)。対応数・完了数と未完了の一覧も返します。コード消去やバッテリーの取り外しでリセットされます。車が対応していれば、今回の走行での進み具合(`this_drive_cycle`)、車が自己申告する準拠 OBD 規格(`obd_standard`。EOBD や JOBD など)と燃料の種類(`fuel_type`)、燃料システムがいまクローズドループかオープンループか(`fuel_system_status`)、車が装着していると申告する O2 センサーの位置(`oxygen_sensors`。例: `B1S1` と `B1S2`。`B2` があればバンク 2 のあるエンジン)も返します。 |
| `format_diagnostic_report` | このセッションの診断レポートを、保存や整備工場への提出に使える読みやすいMarkdown（英語または日本語）にします。故障コード、ライブデータと分けたフリーズフレーム、レディネスを含み、取得できなかった値やエラーもそのまま示します。車台番号やアダプタのアドレスは含まず、車両には通信しません。 |
| `compare_diagnostic_reports` | 2つの診断レポートを比べ、試乗や修理の前後で何が変わったかを示します。増えた・消えたコード、警告灯、完了した・リセットされたレディネスモニター、ライブ値の並び、間にコードが消去された兆候などの中立的な所見を返します。収集済みのレポート（このセッションの直近10件、または以前 `obd2://report/latest` から保存したもの）だけを使い、車両には通信しません。 |
| `read_battery_voltage` | アダプタが測ったOBD-IIポートの電圧（`ATRV`）と、エンジン停止時・始動時の12Vバッテリーの目安。車の制御ユニットではなくアダプタに聞くので、イグニッションがオフでも読めます。バッテリーの負荷試験ではありません。 |
| `read_vin` | ECUから17文字のVINを読み取り、その文字列から分かること（`decoded`：地域、メーカー識別子の登録国、主なメーカー名、年式の候補、チェックディジット）を添えます。外部には問い合わせずオフラインで求め、分からない値は `null` のままです。日本で販売された車の多くは、VINの代わりに `ABC12-1234567`（架空の例）のような短い車台番号を持っています。その場合は `vin` を `null` とし、車台番号を `chassis_number` に、ハイフンの前の部分を `type_code` に示します。多くの車では、型式から「DAA-」などを除いたものと同じです。リコールを調べるとき、メーカーの検索には車台番号を、国土交通省の一覧と [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) には型式を使います。このツール自体は、車両履歴やリコールの確認はしません。 |
| `read_monitor_tests` | 車自身の排出ガス関連の自己診断の結果（Mode 06）。テストごとの値と車が許容する最小値・最大値、合格・不合格・未実施を返し、車が対応していれば気筒ごとの失火回数も返します。失火・触媒・O2センサー・EVAPなど1つの系統に絞って読めます。メーカー定義のテストは意味を推測せず、合否だけを示します。CAN車のみ対応。 |
| `read_ecu_info` | 応答する制御ユニット（エンジン、トランスミッションなど）ごとに、名前、キャリブレーションID（ソフトウェアのバージョン）、キャリブレーション検証番号を読み取ります（Mode 09）。整備工場からソフトウェアのバージョンを聞かれたとき、たとえば更新の対象かを確かめるのに使えます。CAN車（おおむね2008年以降）のみ対応で、ユニットが対応していない項目は推測せず「未対応」と示します。車台番号は読みません。 |
| `connection_status` | アダプター情報と取得できた場合のポート電圧。アダプターへの接続だけでは車両との通信は確認できません。 |
| `find_adapter` | USB・Bluetoothの ELM327 アダプタを自動で探す。アダプタらしいポートだけを短時間開いて識別コマンド `ATZ` を送り、車両には何も送りません |
| `reconnect` | アダプタが応答しなくなったとき（タイムアウト、抜き差し、BluetoothやWiFiの切断）に、サーバーやClaude Desktopを再起動せずに接続し直します。車には何も送りません。 |
| `use_adapter` | 見つかったアダプタに、設定の編集や再起動なしでこのセッションを接続（モックにも戻せます）。先にアダプタの応答を確認し、失敗したら元の接続のままです。シリアルポート名と家庭内ネットワークのWiFiアドレスだけを受け付けます |
| `list_serial_ports` | このPCのシリアルポートと `serial:` の設定値を一覧表示し、USB・Bluetoothアダプタの接続先を探す。ポートは開かず、モックモードでも使えます |
| `clear_dtcs` | コード消去 — **実車では初期状態で無効**。フリーズフレームが消え、モニターがリセットされるため、有効にした場合も、消すたびにアプリの確認画面で承認を求めます（日本語か英語） |

## リソース

Claudeにツールを呼んでもらわなくても、会話に添付できる参考情報です。Claude Desktopでは、添付（＋）メニューのobd2-mcpから選べます。リソースはアダプタや車には一切アクセスしません。

| リソース | 内容 |
|---|---|
| `obd2://guide/adapters` | [アダプタの選び方と差し方](./docs/adapters.md#日本語)（英日） |
| `obd2://guide/troubleshooting` | [接続のトラブルシューティング](./docs/troubleshooting.md#日本語)（英日） |
| `obd2://guide/used-car-check` | [中古車チェックの使い方](./docs/used-car-check.md#日本語)（英日） |
| `obd2://sensors` | 読み取れるライブセンサーの一覧（PID、単位、既定の組み合わせやフリーズフレームに含まれるか） |
| `obd2://scenarios` | 模擬車両のシナリオ一覧 |
| `obd2://report/latest` | このセッションで最後に集めた `read_diagnostic_report`（アダプタのポートやアドレスは除く）。集める前と再起動後は空です |
| `obd2://report/latest.md`、`obd2://report/latest.ja.md` | 同じレポートを読みやすいMarkdown（英語・日本語）にしたもの。保存や整備工場への提出に使えます |
| `obd2://reports/{number}` | このセッションのレポートを `session_report_number` で指定（直近10件を保持、アダプタのポートやアドレスは除く）。集めると一覧に表示されます。修理や試乗の前に保存しておけば、あとで比べられます |
| `obd2://code/{code}` | 故障コードの系統、意味を定めるのがSAEかメーカーか、分かる範囲ではそのコードの範囲が属する分野（個々のコードの意味そのものは含みません）。このセッションで読んだコードを補完します |
| `obd2://sensor/{name}` | 1つのセンサーのPID・単位・説明。センサー名を補完します |

3つのガイドは英語と日本語で提供されます。スペイン語の短い版はリソースには含まれず、[スペイン語の目次](./docs/README.es.md)から読めます。

引数の補完に対応したクライアントでは、プロンプトの `language` 引数に言語の候補も表示されます。

## automotive-ai-skills との連携 🔧

このサーバーは「道具」レイヤーです。「知識」レイヤー — コードから原因への推論方法、部品を買う前に試すべきテスト、プロに任せる境界 — は [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) が担います:

```text
/plugin marketplace add shoka-jp/automotive-ai-skills
/plugin install automotive-ai-skills@automotive-ai-skills
claude mcp add obd2 -- node "/absolute/path/to/obd2-mcp/dist/index.js"
```

両方入れると、Claudeが実車からコードを読み、**その上で診断ワークフローを回します**。

## 安全設計とスコープ

- **実車のコード消去は初期状態で無効です。** モード04を使うには、サーバー起動前に `OBD2MCP_ENABLE_CLEAR=1` を設定し、`confirm` 引数を true にしたうえで、別途表示されるMCP確認フォームで承認してください。フォーム確認に非対応のクライアントでは実車の消去はできません。確認が人に提示されることはクライアントに依存し、サーバー側では承認者の本人確認はできません。モックでは消去をテストできます。
- **ツールの注釈。** 各ツールに表示用のタイトルを付けています。読み取りツールは読み取り専用、`clear_dtcs` は破壊的な操作として注釈しているため、MCPクライアントが表示や確認の方法を区別できます。注釈はクライアント向けの目安であり、上記の保護に代わるものではありません。
- **応答の制限。** 複数の制御ユニット（エンジンと自動変速機など）が応答する車では、故障コードをすべてのユニットから読み取ってユニット別に示し、そのほかの値はエンジンのユニットのものを返します。アドレスからどれがエンジンか分からない古い車では、エンジンのレディネスモニターを持つユニットが1つだけなら、それをエンジンとみなし、結果の `engine_module` に示します。それでも分からない場合や、どのユニットの応答かをアダプタが示さない場合は、推測せずその旨のエラーを返します。ディーゼル（圧縮着火）エンジンには専用のレディネスモニターで対応します。おおむね2007年より前のディーゼル車は、ガソリン車と同じ名前のモニターを返します。どちらのエンジンか車の応答から分からないときは、`engine_type` を `null`（不明）とします。VINと車台番号の読み取りは、データ項目数 `01` に17文字が続くCAN形式の応答と、CANより古い通信規格の番号付き5行の応答に対応します。その17文字は、有効なVINか、ハイフンのある車台番号（足りない分をゼロか空白で埋めたもので、2回読んで同じになるもの）でなければなりません。それ以外はエラーとし、番号は出さずに応答の形だけを示します。アダプターのタイムアウトや切断後は、Claudeに再接続を頼んでください（だめなときはサーバーを再起動）。実車とアダプターでの互換性は別途確認が必要です。
- **診断の支援であって、判決ではありません。** コードは「失敗したテスト」を示すもので「壊れた部品」ではありません。お金を使う前に物理テストで確定させ、安全系(ブレーキ、燃料、SRS、高電圧)はプロに任せてください。
- 運転しながらAIとやり取りしないでください。読み取りは停車中に。
- **安全やセキュリティに関わる問題を見つけたら、** 公開Issueではなく[SECURITY.md](./SECURITY.md#日本語)の手順で非公開で報告してください。

## 開発

```bash
git clone https://github.com/shoka-jp/obd2-mcp.git
cd obd2-mcp
npm ci
npm test        # ビルドし、モック車両ですべてのテストを実行
npm run test:package  # 配布用tarballを別環境へインストールして検証
npm run build:mcpb    # Claude Desktop拡張機能を build/mcpb に準備（docs/releasing.md 参照）
node dist/index.js --help  # コマンドラインのオプションと環境変数の一覧
```

モック車両はELM327プロトコルレベルで応答するため、テストはパース系全体(マルチフレームのVIN応答含む)を通ります。

## ロードマップ

現在のリリース状況、今後の改善案、参加方法は[開発ロードマップ](./docs/roadmap.ja.md)をご覧ください。優先順位は利用者の声に応じて見直し、公開時期は確約していません。

## プロジェクトを応援する

- **質問や感想：** [Discussions](https://github.com/shoka-jp/obd2-mcp/discussions)へどうぞ。[初めて使った感想](https://github.com/shoka-jp/obd2-mcp/issues/new?template=first-experience.yml)も送れます（GitHub上で公開されます）。日本語・英語・スペイン語を歓迎します。
- **不具合の報告：** [Issue](https://github.com/shoka-jp/obd2-mcp/issues)に、アダプタの種類、OS、接続方法、期待した結果と実際の結果を書いてください。ログから車台番号などの個人情報を取り除いてください。
- **開発への参加：** [初めての方向けIssue](https://github.com/shoka-jp/obd2-mcp/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22)から選べます。[貢献ガイド](./CONTRIBUTING.md#日本語)もご覧ください。
- **応援：** リポジトリにStarを付ける、必要としている人に紹介する、[開発者をフォロー](https://github.com/shoka-jp)する、[GitHub Sponsors](https://github.com/sponsors/shoka-jp)で支援する、のどれも励みになります。

## ライセンス

[MIT](./LICENSE) © 2026 Sho Kamakura
