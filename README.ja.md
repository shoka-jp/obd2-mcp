# obd2-mcp

[English](./README.md) | **日本語** | [Español (guías rápidas)](./docs/README.es.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Mock and package checks](https://github.com/shoka-jp/obd2-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shoka-jp/obd2-mcp/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/shoka-jp/obd2-mcp)](https://github.com/shoka-jp/obd2-mcp/releases/latest)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-io.github.shoka--jp%2Fobd2--mcp-4b7bec)](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.shoka-jp/obd2-mcp)
[![Claude Desktop拡張機能](https://img.shields.io/badge/Claude_Desktop-1%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB%E3%81%AE%E6%8B%A1%E5%BC%B5%E6%A9%9F%E8%83%BD_%28.mcpb%29-d97757)](https://github.com/shoka-jp/obd2-mcp/releases/latest)

**Claudeが、あなたの車のデータを直接読めるように。** obd2-mcpは無料のMCPサーバー（AIアプリに機能を加えるプログラム）です。車の診断用コネクタ（OBD-II）に挿した安価なELM327アダプタを通じて、故障コード、故障したときの記録（フリーズフレーム）、センサーの現在値、車の自己診断の進み具合と結果（レディネスモニターなど）、車台番号（VIN）を読み取ります。

Claudeに「エンジン警告灯が点いたのはなぜ？」と聞くと、実際の故障コードを、消える前に車から読み取り、原因を推論します。中古車を買う前の確認、車検前の警告灯・故障コードの確認（合否の判定ではありません）、修理後の確認、整備工場に渡すレポートの作成にも使えます。

**インストールの前に、見てみる：** [ブラウザーで練習用の車を読めます](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)。スマートフォンでもパソコンでも使え、会員登録はいりません。obd2-mcpの読み取りのコードで動いています。画像は、結果の最初の部分です。

<a href="https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html"><img src="docs/images/practice-car-ja.png" width="340" alt="練習用のデータです。あなたの車ではありません。エンジン警告灯は、ついています。故障コードは1件です：P0420。コードが示すのは、異常が見つかった検査の名前です。こわれた部品の名前ではありません。ここで分かるのは、おもにエンジンのことです。ブレーキ、エアバッグ、タイヤ、ハンドルは見ていません。"></a>

**既定は読み取りのみ。** 最初は模擬車両で動きます。ツールは車両から読み取るだけで、任意のコマンドを送るツールはありません。唯一車の状態を変えるコード消去は、自分で有効にして確認画面で承認しない限り、実車では使えません（[安全設計とスコープ](#安全設計とスコープ)）。

**実車での動作は、まだ確認できていません。** このプロジェクトのテストは、模擬の車とアダプタだけで行っています。実車での報告は[動作報告のあった環境](./docs/compatibility.md#日本語)に載せています。

![3ステップ：Claude Desktop拡張またはnpxでインストール、check_engine_lightプロンプトで模擬車両を試す、アダプタを挿してイグニッションをONにし、Claudeに接続を頼む。最初は模擬データで、既定は読み取りのみ、実車のコード消去は無効です。](docs/images/get-started-ja.svg)

### 必要なもの

- **車のそばに持って行けるパソコン。** [Claude Desktop](https://claude.ai/download)（Claudeのパソコン用アプリ）とClaudeのアカウントも必要です。obd2-mcpは無料ですが、Claudeの料金はプランによって異なります。Claudeで使うには、スマートフォンだけでは足りません。Claudeはネットがないと動かないため、車のそばでは、スマートフォンのテザリングなどでパソコンをネットにつなぎます。車のそばでネットが使えないときは、[先に読んで、後で聞けます](./docs/adapters.md#車のそばでネットが使えないとき)。パソコンがないときは、アダプタがあれば、AndroidのChromeで開く[ブラウザーのページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)でも故障コードを読めます（実験中で、本物のアダプタではまだだれも試していません）。
- **ELM327アダプタ。** USBかクラシックBluetoothのものを選びます。iPhone用のもの（Bluetooth LEのみの製品）は、Claude Desktopの拡張機能でも、Claude Codeのプラグインでも使えません。すでに持っているなら、WindowsかmacOSのパソコンのChromeかEdgeで[ブラウザーのページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)を開き、アダプタをペアリングせずに車を読んで、その文章をClaudeに貼り付けてください（iPhoneでは使えません。本物のアダプタでは、まだだれも試していません）。**見分け方：** パソコンにつなぐケーブルがあれば、USB。自分でWiFiの電波を出すなら、WiFi（ページでは使えません）。どちらでもなければ、箱や商品説明を見ます。「Windows」「2.0」「2.1」「3.0」とあれば、クラシックBluetooth（ペアリングで番号を聞かれないものもあります）。「BLE」「4.0」「iPhone」だけなら、多くはBluetooth LEです。こちらはペアリングしないでください。
- **応答する車。** 多くの電気自動車、一部の最新の車、一部の古い車は応答しません。読めるのはエンジンと排出ガスに関する標準のデータだけで、ABSやエアバッグの警告灯のコードは読めません。

アダプタを買う前に、[使えるアダプタと車](./docs/adapters.md#日本語)を確認してください。

### インストール

- **Claude Desktop：** [最新リリース](https://github.com/shoka-jp/obd2-mcp/releases/latest)から `obd2-mcp-0.12.0.mcpb` をダウンロードして開きます（[詳しく](#claude-desktop拡張機能としてインストール)）。
- **Claude Code：** `/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp` と入力します（[必要なもの](#claude-codeプラグインを入れる)、[ほかのMCPクライアント](#gitもビルドも使わない方法)）。

最初は模擬車両（暖機済みでアイドリング中、P0420を記録したセダン）につながるので、アダプタを買う前にすべて試せます。「模擬車両の故障コードを読んで、お金をかける前に確認すべきことを教えて」と聞いてみてください。実車では、アダプタを挿してイグニッションをONにし、Claudeに接続を頼みます（[方法](#実車への接続)）。

### Claudeを使わずに、ターミナルで試す

AIクライアントも車も不要です。Node.js 22または24とnpmを用意し、次を実行します。

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz -- obd2-mcp --demo --summary --lang ja
```

[v0.12.0リリース](https://github.com/shoka-jp/obd2-mcp/releases/tag/v0.12.0)に添付したパッケージを取得し（Gitやビルドは不要）、模擬車両の要約を表示します。記録コードは `P0420`、警告灯は点灯、エンジン回転数は約740 rpmです。ツールの応答全体を見る場合は `--summary --lang ja` を外します（[応答の例](./docs/demo-results.md)）。[車なしで試せるモック体験ガイド](./docs/try-mock.md#日本語)もあります。

## 始め方を選ぶ

| やりたいこと | 始め方 | 必要なもの |
|---|---|---|
| すぐに結果を見てみる | [ブラウザーで練習用の車を読む](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html) | スマートフォンかパソコン |
| AIクライアントも車もなしで、ツールの応答を見る | 上のデモコマンド | Node.js 22または24 |
| Claude Desktopで使う | [`.mcpb` 拡張機能をインストール](#claude-desktop拡張機能としてインストール) | Claude Desktop |
| Claude Codeで使う | [プラグインを入れる](#claude-codeプラグインを入れる) | Gitと、Node.js 22または24 |
| ほかのMCPクライアントで使う | [`npx` でリリースパッケージを登録](#gitもビルドも使わない方法) | Node.js 22または24 |
| 中古車を、買う前や買ったすぐ後に確認する | [家で準備し、車の所で `used_car_check` プロンプトを使う](./docs/used-car-check.md#日本語) | [パソコンとアダプタ](#必要なもの)、買う前なら売り手の了承 |
| 車検に備える | [数週間前に自分で確かめられること](./docs/shaken-check.md#日本語) | [パソコンとアダプタ](#必要なもの) |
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

## 実車への接続

[車のそばでネットにつながるパソコンと、アダプタ](#必要なもの)が必要です。対応状況は車種・販売地域・通信規格・アダプタ・接続方式によって異なり、このプロジェクトでは実車とアダプタをまだ検証していません。

1. **停車して**、アダプタを車のOBD-IIポート（[場所](./docs/adapters.md#差し込む場所)）に挿し、イグニッションをONにします（スタートボタンの車では、ペダルを踏まずに、警告灯が点くまでボタンを押します）。
2. **USB：** ケーブルをパソコンにつなぎます。**クラシックBluetooth：** ここで、パソコンのBluetooth設定からペアリングします。アダプタは車から電気をもらって動くため、家ではパソコンから見つかりません。**WiFiとBluetooth LE** には制限があります。出かける前に[アダプタの選び方](./docs/adapters.md#日本語)を読んでください。
3. **「車のアダプタにつないで」と頼みます。** ポート名の入力や再起動は不要です。アダプタが応答しても、車が応答するとは限りません。まず、故障コードなど読み取りだけの確認から始めてください。
4. **終わったらアダプタを抜きます。** 常に電気を使うアダプタが多く、何日も挿したままだとバッテリーが上がることがあります。

うまくいかないときは、[接続のトラブルシューティング](./docs/troubleshooting.md#日本語)を参照してください。

**手順3で行われること：** `find_adapter` は、アダプタらしいポート（既知のUSBシリアル変換チップやBluetoothのシリアルポート。WiFiアダプタの場合は、よく使われる初期アドレス）だけに識別コマンド（`ATZ`）を送り、車両には何も送りません。そのあとClaudeがあなたに確認し、`use_adapter` がアダプタの応答を確かめてから、このセッションの接続先を切り替えます。安全のため、受け付けるのはシリアルポート名、Bluetooth LEの機器ID、家庭内ネットワークのWiFiアドレスだけです。コード消去は、自分で有効にしていない限り無効のままです。

**再起動後も同じ接続先を使うときは、** 拡張機能や[プラグイン](#claude-codeプラグインを入れる)の設定では **Adapter connection** に、ほかのクライアントでは `OBD2MCP_CONNECTION` か `--connection` に、次の値を指定します。

| アダプタ | 接続先 |
|---|---|
| USB / Bluetooth（シリアル） | `serial:COM3`（Windows）/ `serial:/dev/ttyUSB0`（Linux）/ `serial:/dev/tty.usbserial-XXXX`（macOS） |
| LinuxでのBluetooth | `serial:/dev/rfcomm0`（アダプタをペアリングし、`rfcomm` で割り当てたあと。[手順](./docs/troubleshooting.md#bluetoothアダプタ)） |
| WiFi | `tcp:192.168.0.10:35000`（IPv6アドレスは `tcp:[fe80::1]:35000` のように角括弧で囲みます） |
| Bluetooth LE専用（実験的、v0.10.0以降、拡張機能とプラグインでは使えません） | `ble:<ID>`（追加パッケージが必要。[手順](./docs/adapters.md#bluetooth-le専用アダプタ実験的)） |
| 模擬車両（既定） | `mock` |

**ポート名：** Claudeに `list_serial_ports` を実行してもらうか、ターミナルで `obd2-mcp --list-ports` を実行します。どちらも、ポートを開かずに `serial:` の値を一覧で示します（[どれがアダプタか分からないとき](./docs/troubleshooting.md#正しい接続先を調べる)）。

**そのほかの設定：** `OBD2MCP_BAUD` はシリアルのボーレートです（既定は38400。115200が必要なアダプタもあります）。`OBD2MCP_UNITS=imperial` にすると、回答と読みやすいレポートを°F・mph・マイル・psiで表示します。ツールのデータはメートル法のままです。拡張機能とプラグインでの名前は「Serial baud rate」と「Units」です。コマンドでは、設定なしで `--units imperial` を付けても同じです（例：`obd2-mcp --report --lang ja --units imperial`）。

**実車で試していただけませんか？** 報告はまだ1件もありません。[20分でできる最初の1件](./docs/first-real-car.md#日本語)をお待ちしています。動いた場合も動かなかった場合も、[動作報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)をお願いします。報告は[動作報告のあった環境](./docs/compatibility.md#日本語)に掲載します。`obd2-mcp --check` は、報告に貼り付けられる要約を表示します。アダプタを挿してイグニッションをONにしてから実行すると、アダプタを探し、読み取り専用の確認を1つずつ行い、アダプタ、通信規格、電圧、手順ごとの結果を示します。車台番号、ポート名、アドレスは含みません。WiFiやBluetooth LEのアダプタでは `--wifi` や `--ble` を、接続先を指定するなら `--connection serial:COM3` を付けます。`--record my-car.txt` を付けると、アダプタと車が返した内容もファイルに残り、不具合の原因を調べるのに使えます。

ターミナルでの `obd2-mcp` は、[デモコマンド](#claudeを使わずにターミナルで試す)と同じく `npm exec --yes --package=<リリースの.tgzのURL> -- obd2-mcp` のことです。ソースからビルドした場合は `node dist/index.js` に読み替えてください。`npm exec` と `npx` は起動のたびにパッケージを確かめに行くため、一度使ったあとでもインターネットが必要です。ネットのない所で車を読むときは、`npm install -g <リリースの.tgzのURL>` で一度インストールしておきます。

## ガイド付きプロンプト

何を聞けばよいか分からないときは、用意された6つのプロンプトを使えます。Claude Desktopでは添付（＋）メニューのサーバー名の下に表示され、Claude Codeではスラッシュコマンドになります。`/` に続けて、`/check_engine_light` のように名前の一部を入力してください。

| プロンプト | 内容 |
|---|---|
| `check_engine_light` | 整備相談レポートを取得し、各故障コードを平易に説明します。フリーズフレームと現在値を分け、整備工場へ行く前に確認できる安価な点検を挙げます。症状と返答言語（例：日本語）を任意で指定できます。 |
| `workshop_handover` | 整備士に渡すレポートを作り、その前に短いメモを付けます。メモに書くのは、あなたの言葉、読み取れなかったもの、整備工場への質問です。車台番号や個人情報は含めません。 |
| `inspection_check` | 排出ガス検査の前や、修理・バッテリー交換のあとに使います。警告灯、故障コード、消去しても残るコード、レディネスモニターを読み、検査を受ける国の一般的な基準（米国と日本）を、合否の判定ではなく目安として説明し、モニターが未完了のときの対処を案内します。日本の車検では、OBD検査の対象の車かどうかの見分け方、そこで見られること、そのうちこのツールで読めるもの、整備工場に頼むことを伝えます（[数週間前にすること](./docs/shaken-check.md#日本語)）。コードの消去は提案しません。年式・燃料・地域と返答言語を任意で指定できます。 |
| `after_repair_check` | 修理や部品交換のあとに使います。故障コード、消去しても残るコード、レディネスモニターを読み、修理前のレポートがあれば比べ（`compare_diagnostic_reports`）、故障が再び検出されていないか、消去しても残るコードが残っているのは「修理失敗」ではなく「まだ確認されていない」ことを意味する理由、確認に必要な走行を説明します。整備工場の作業の良し悪しは判断しません。修理内容と返答言語を任意で指定できます。 |
| `used_car_check` | 購入を検討している、または買ったばかりの中古車向けです。買う前なら売り手の了承を得たうえで、故障コード・消去しても残るコード（`read_permanent_dtcs`）・レディネスモニターを読み、最近コードを消した可能性を「証拠」ではなく「確認すべき質問」として示し、試乗後の再確認を提案し、売り手への質問と、点検で見てもらう点をまとめます。売り手の説明と返答言語を任意で指定できます。[使い方](docs/used-car-check.md#日本語) |
| `connect_adapter` | `find_adapter` でUSB・Bluetooth・WiFiアダプタを探し、確認のうえ `use_adapter` で接続して動作を確かめ、設定を保存する方法を案内します。ポート名を尋ねないなど、ITに詳しくない人向けの流れです。 |

サーバーは接続時にも使い方の指示を送るため、プロンプトを使わなくても、Claudeは、模擬データであることの明示、模擬車両を読む前に接続を勧めること、コードを消去しないことを把握できます。プロンプトはClaudeへの指示文で、車両へのアクセスは読み取り専用のツールを通じて行います。コードを消去しない、車台番号を要求しない、模擬データや未取得の値を明示する、と指示しています。

## ほかのMCPクライアントで使う・ソースからビルドする

### Claude Code：プラグインを入れる

Claude Code 2.1.275以降、Git、Node.js 22または24が必要です。ターミナルで次を実行します。

```bash
claude plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp
```

セッションの中では、`/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp` と入力します（先に、信頼するかどうかを聞かれます）。入れたあとや更新したあとの最初の起動で、Claude Desktopと同じファイルをダウンロードするので、家で済ませてください。Windowsでも同じコマンドですが、確認したのはまだLinuxだけです。

- **設定：** Claude Desktopの拡張機能と同じ項目です。`/plugin` を開き、**Installed** で **OBD-II Car Diagnostics (ELM327)** を選び、**Configure** に進みます。実車のアダプタを固定するには、**Adapter connection** に `serial:COM3` などを設定します。このページで「ほかのクライアント」向けに書いている環境変数では、これらの設定は変わりません。
- **更新：** `claude plugin update obd2-mcp@obd2-mcp` を実行し、Claude Codeを起動し直します。
- **ツールが出ないとき：** `/plugin` の **Errors** に、ダウンロードに失敗したなどの理由が表示されます。ネットにつながる所で、Claude Codeを起動し直してください。
- **以前に `claude mcp add` で登録した場合：** その登録を、登録したときと同じフォルダで消してください（`claude mcp remove obd2`）。残しておくと同じツールが2つずつ見え、片方は模擬車両を読むことがあります。

### Gitもビルドも使わない方法

Node.js 22または24とnpmがあれば、MCPクライアントからv0.12.0のリリースパッケージを直接起動できます。先にこのページ冒頭のデモコマンドを1回実行してください。パッケージがnpmのキャッシュに保存され、クライアントの初回起動でダウンロードを待たずに済みます（Windowsでの確認では約40秒かかりました）。

**Claude Code（プラグインを使わない場合）：**

```bash
claude mcp add obd2 -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz obd2-mcp
```

Windows（WSLではない環境）では `npx` の前に `cmd /c` を付けます。実車のアダプタを使う場合は、`--` の前に `--env OBD2MCP_CONNECTION=serial:COM3` を付けます。

**拡張機能を使わないClaude Desktop**（`claude_desktop_config.json`）:

```json
{
  "mcpServers": {
    "obd2": {
      "command": "npx",
      "args": ["-y", "--package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz", "obd2-mcp"]
    }
  }
}
```

このファイルは、Claude Desktopの **Settings > Developer > Edit Config**（英語表示での名称。表示言語によって異なります）から開けます。場所は、macOSでは `~/Library/Application Support/Claude/claude_desktop_config.json`、Windowsでは `%APPDATA%\Claude\claude_desktop_config.json` です。保存したら、Claude Desktopを完全に終了してから起動し直してください。サーバーは起動時にだけ読み込まれます。それでもサーバーが起動しない、ツールが表示されないときは、[トラブルシューティングのClaude Desktopの節](./docs/troubleshooting.md#claude-desktopでサーバーが起動しないツールが表示されない)を参照してください。

Windowsでは `"command": "cmd"` とし、`args` の先頭に `"/c", "npx"` を加えます。実車のアダプタを使う場合は `"env": {"OBD2MCP_CONNECTION": "serial:COM3"}` を追加します。URLはv0.12.0を指しているため、更新するときはURLを変更してください。

**Codex CLI:**

```bash
codex mcp add obd2 -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz obd2-mcp
```

サーバーが `~/.codex/config.toml` に登録されます。実車のアダプタを使う場合は、Claude Codeと同じように `--env` を付けます。

**Gemini CLI**（`~/.gemini/settings.json`、またはプロジェクト内の `.gemini/settings.json`）: 上のClaude Desktopと同じ `mcpServers` の内容を追加します（実車のアダプタを使う場合の `env` も同じです）。

**VS Code（GitHub Copilot）**（`~/.copilot/mcp-config.json`、またはワークスペース直下の `.mcp.json`）: 上のClaude Desktopと同じ `mcpServers` の内容を追加し、`"obd2"` の中に `"type": "stdio"` と `"tools": ["*"]` を加えます。`["*"]` はサーバーの全ツールを使えるようにする指定で、ツール名を並べれば絞り込めます。以前の `.vscode/mcp.json` は非推奨です。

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

最後のコマンドが絶対パスを表示します。以下の `/absolute/path/to/obd2-mcp/dist/index.js` を、そのパスに置き換えてください。WindowsのJSON設定でも、区切り文字にスラッシュを使えます。

- **Claude Code：** `claude mcp add obd2 -- node "/absolute/path/to/obd2-mcp/dist/index.js"`
- **Claude Desktop：** 上に示した設定の中を、`"command": "node"` と `"args": ["/absolute/path/to/obd2-mcp/dist/index.js"]` に変えます。

### 別のモックシナリオを試す

別の模擬車両を選ぶには、拡張機能やプラグインの設定の **Mock scenario** か、ほかのクライアントの設定の `OBD2MCP_MOCK_SCENARIO` に名前を指定し、サーバーを再起動します。デモのコマンドには `--scenario cleared` のように付けます。

- `catalyst`（既定）：P0420
- `healthy`：コードなし
- `misfire`：P0301。バンクが2つあるエンジン
- `lean`：P0171と、高めの燃料補正
- `evap`：P0456。蒸発ガス系統の微小な漏れ
- `cleared`：最近コードを消した車。`used_car_check` プロンプトで試せます
- `partial`：P0128。応答しないセンサーがあり、フリーズフレームなし
- `diesel`：P2463。粒子状物質フィルターのすすの堆積と、ディーゼル用のレディネスモニター

それぞれの内容と[質問例](./docs/try-mock.md#シナリオごとの質問例)は、モック体験ガイドにあります。いずれも学習用の模擬データで、故障診断や実在の車両のデータではありません。コードを消去しても、変わるのは模擬車両だけです（消去しても残るコードは、実車と同じく残ります）。知らない名前を指定すると起動を中止し、実車への接続ではこの設定を使いません。

## 整備相談レポート

「整備工場に渡すレポートを作って」と頼むか、`workshop_handover` プロンプトを使います。`read_diagnostic_report` が、故障コード（記録・保留・消去しても残るコード）、フリーズフレーム、ライブセンサー、レディネスを取得時刻付きで集めます。`format_diagnostic_report` は、それを印刷や送信に使える読みやすい形（日本語か英語）にします。`obd2://report/latest.ja.md` として添付することもできます。

読み取れなかった項目は、`null` かエラーとしてそのまま残します。読みやすい形では、読めなかった部分があれば最初にそう書き、コードがないときは、それだけでは故障がないと言えないことも書きます。センサーは順番に読むため、同じ瞬間の値とは限りません。車台番号は読み取らず、接続先のポートやアドレスも含めません。コードも消去しません。それでも、アダプタのエラー文に機器の情報が入ることがあるため、渡す前に内容を確認してください。整備工場に相談するための記録であり、故障の診断ではありません。

**車のそばでAIアプリやネットが使えないとき：** ターミナルで `obd2-mcp --report --lang ja` を実行すると、同じレポートを読んで表示します。後からClaudeなどに聞けます（[方法](./docs/adapters.md#車のそばでネットが使えないとき)）。故障コードがあれば、レポートの下に、[多くのコードを説明したページ](https://shoka-jp.github.io/automotive-ai-skills/tools/trouble-codes.ja.html)へのリンクが出ます。ネットにつながったら開いてください。意味、先に見られる所、整備工場で聞くことが分かります。

**関連するセンサー。** 次の表のコードが記録・保留・消去しても残るコードのどれかにあるときは、関連するセンサーも読み取り、車が応答したものだけを残します（応答しない車も多く、故障のしるしではありません）。追加したセンサーと、1回の値では分からないことは、`added_for_codes` と読みやすい形のレポートに書かれます。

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

ライブセンサーを自分で選ぶときは、`{"pids":["rpm","coolant_temp"]}` のように名前を指定します。指定したものだけを読み、分からない名前は、そのセンサーだけがエラーになります。名前を指定しないか、空の一覧を渡すと、既定の項目を読みます。車が数えていれば、コード消去後の走行距離と暖機回数も読みます。

**何が変わったかを見る：** 試乗や修理のあとにもう一度レポートを集め、「前のレポートと比べて」と頼みます。`compare_diagnostic_reports` が、増えた・消えたコード、警告灯、完了した・リセットされたレディネスモニター、ライブ値の並びを示し、その間にコードが消去された兆候を指摘します。消えたコードについては、そのあと車がその部分を調べ直したかどうかも示します。修理のあとは、ふつう工場がコードを消すので、調べ直しても出ていないときに初めて、よい知らせになります（[模擬車両で試す](./docs/try-mock.md#2つのレポートを比べる)）。日をまたいで比べるときは、**レポート履歴フォルダ**を設定します（拡張機能やプラグインの設定では「Report history folder」、ほかのクライアントでは `OBD2MCP_REPORT_DIR`）。実車のレポートがそこにJSONで保存され、再起動後も最新10件が読み込まれます。フォルダを設定しない場合は、`obd2://report/latest` を保存しておけば、あとでClaudeが `earlier_report_json` としてツールに渡せます。

## 対応するライブセンサーの確認

ライブセンサーを選ぶ前に、`read_supported_pids` の実行をClaudeに頼みます。どのセンサーに対応しているかを車に問い合わせます（Mode 01の `0100` から、車が示す範囲まで。最大で `01A0`）。センサーの値や車台番号は読みません。返された `supported_sensor_names` の名前を、`read_live_data` や `read_diagnostic_report` の `pids` に指定します。

結果は、センサーごとに `supported`（対応）、`not_advertised`（車が対応を示していない）、`unknown`（応答を読み取れず不明）のどれかです。`NO DATA` や壊れた応答を「非対応」とは扱わず、`complete: false` の付いたエラーにして、それまでの結果を残します。車が対応を示していても、値が読めるとは限りません。

プロトコルの参考資料：[ELM327データシートの「Talking to the Vehicle」](https://elmelectronics.com/wp-content/uploads/2020/05/ELM327DSL.pdf)、[python-OBDのコマンド表](https://python-obd.readthedocs.io/en/latest/Command%20Tables/)。

## ツール一覧

| ツール | 内容 |
|---|---|
| `read_supported_pids` | どのライブセンサーに対応しているかを車に問い合わせます（[詳しく](#対応するライブセンサーの確認)）。エンジン以外の制御ユニットだけが対応するセンサー（ハイブリッドバッテリーなど）は、そのユニットのアドレスとともに示します。 |
| `read_diagnostic_report` | 故障コード、消去しても残るコード、フリーズフレーム、ライブデータ、レディネスを、取得時刻付きの1つのレポートにまとめます（[詳しく](#整備相談レポート)）。 |
| `read_dtcs` | 記録済み・保留中の故障コード、警告灯の状態、コードの数。複数の制御ユニット（エンジンと変速機など）が応答する車では、すべてのユニットのコードを一覧に含め、どのユニットのコードかを `modules` に示します。`null` は「応答なし」で、「コードなし」ではありません。コードがないと応答しない古い車では、車の状態の応答（0件、警告灯は消灯）からそう分かる場合だけ一覧を空とし、その根拠を `stored_dtcs_note` に示します。車が数えている件数より少ない記録済みコードしか送られてこない場合は、`stored_dtcs` を `null` とし、届いた分を `stored_dtcs_incomplete` に示します。`code_info` は、各コードの系統、意味を定めているのがSAE（全メーカー共通）かメーカーか、分かる範囲ではその分野 `area`（例：`ignition system or misfire`＝点火系または失火。コード群の分類で、1つのコードの意味ではありません）を示します。 |
| `read_permanent_dtcs` | 消去しても残る故障コード（Mode 0A）。車が修理を確認するまで残るため、最近コードを消したかどうかの手がかりになります（中古車の確認など）。対応していない車（2010年頃より前に多い）では `null` で、「コードなし」という意味ではありません。 |
| `read_freeze_frame` | フリーズフレームを記録させたコードと、その瞬間のエンジンの状態。 |
| `read_live_data` | 63種類のライブセンサー。エンジン回転数、温度、燃料補正、吸入空気量、O2センサー、空燃比（λ）、燃料消費率、トルク、ハイブリッドバッテリーなど。`speed`・`coolant`・`水温` のような別名やPIDコード（`010C`）も使え、分からない名前には候補を示します。バンク2のO2センサーは、車によって番号の付け方が違うため、名前がいくつかあります。その車に合わない名前は、別のセンサーの値を返さずにエラーにします。独自の目盛りを使う車（PID 4F・50）や、新しい車のPID（66・67・68）にも対応しています。目盛りを読み取れないときは、値を返しません。 |
| `watch_live_data` | 停車中に最大4つのライブセンサーを5〜30秒間くり返し読み、値の変化を見ます（暖機中の水温など）。時刻付きの記録と、センサーごとの最小・最大・最初・最後の値を返します。 |
| `read_readiness` | 排出ガス関連の自己診断（レディネスモニター）のうち、どれが完了しているか。コード消去やバッテリーの取り外しでリセットされます。車が対応していれば、今回の走行での進み具合（`this_drive_cycle`）、準拠するOBD規格（`obd_standard`）、燃料の種類（`fuel_type`）、クローズドループかオープンループか（`fuel_system_status`）、装着されているO2センサー（`oxygen_sensors`）も返します。 |
| `format_diagnostic_report` | レポート（以前のものも）を、保存や整備工場への提出に使える読みやすいMarkdown（日本語か英語）にします。 |
| `compare_diagnostic_reports` | 修理の前後など、2つのレポートを比べます。このセッションの直近10件か、以前保存したものを使います。 |
| `read_battery_voltage` | アダプタが測ったOBD-IIポートの電圧（`ATRV`）と、12Vバッテリーの目安。イグニッションがOFFでも読めます。バッテリーの負荷試験ではありません。 |
| `read_vin` | VINと、その文字から分かること（`decoded`：地域、国、主なメーカー、年式の候補、チェックディジット）。オフラインで求め、分からない値は `null` のままです。日本で販売された車の多くは、VINの代わりに `ABC12-1234567`（架空の例）のような短い車台番号を持っています。その場合は `chassis_number` に車台番号を、`type_code` にハイフンの前の部分を示します。多くの車では、型式から `DAA-` などを除いたものと同じです。リコールを調べるとき、メーカーの検索には車台番号を、国土交通省の一覧と [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) には型式を使います。このツール自体は、車両履歴やリコールの確認はしません。 |
| `read_monitor_tests` | 車自身の排出ガス関連の自己診断の結果（Mode 06）。値と許容範囲、合格・不合格・未実施を示し（メーカー定義のテストの意味は示しません）、車が対応していれば気筒ごとの失火回数も返します。CAN車（おおむね2008年以降）のみ対応。 |
| `read_ecu_info` | 応答する制御ユニットの名前、ソフトウェアのバージョン（キャリブレーションID）、検証番号（Mode 09）。整備工場がソフトウェア更新の対象かを確かめるときなどに使えます。車台番号は読みません。CAN車のみ対応。 |
| `connection_status` | アダプタの情報とポートの電圧。アダプタが応答しても、車が応答するとは限りません。アダプタの名前から互換チップと考えられるときは、`adapter_note` にその意味を示します（[アダプタのせいか、車のせいか](./docs/troubleshooting.md#アダプタのせいか車のせいか)）。レポート履歴フォルダに以前のレポートがあるときは、`saved_reports` で知らせます。 |
| `find_adapter` | USBかクラシックBluetoothのアダプタを探します。`include_wifi` や `include_ble` を付けると、WiFiやBluetooth LEのアダプタも探します。アダプタらしいものだけに識別コマンド `ATZ` を送り、車には何も送りません。 |
| `reconnect` | 応答しなくなったアダプタ（タイムアウト、抜き差し、BluetoothやWiFiの切断）に、再起動せずに接続し直します。車には何も送りません。 |
| `use_adapter` | 見つかったアダプタに、設定の編集や再起動なしでこのセッションを接続します（模擬車両にも戻せます）。アダプタが応答しなければ、元の接続のままです。受け付けるのは、シリアルポート、Bluetooth LEの機器ID、家庭内ネットワークのWiFiアドレスだけです。 |
| `list_serial_ports` | このパソコンのシリアルポートと `serial:` の値を、ポートを開かずに一覧表示します。 |
| `clear_dtcs` | 応答するすべての制御ユニットの記録済みコードを、フリーズフレームとともに消去し、レディネスモニターをリセットします。**実車では初期状態で無効**です。有効にした場合も、消すたびにアプリが承認を求めます（日本語か英語。[条件](#安全設計とスコープ)）。 |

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

## automotive-ai-skills との連携 🔧

このサーバーは「道具」レイヤーです。「知識」レイヤー — コードから原因への推論方法、部品を買う前に試すべきテスト、プロに任せる境界 — は [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) が担います:

```text
/plugin install automotive-ai-skills --marketplace shoka-jp/automotive-ai-skills
```

両方入れると、Claudeが実車からコードを読み、**その上で診断ワークフローを回します**。

## 安全設計とスコープ

- **実車のコード消去は初期状態で無効です。** モード04を使うには、サーバー起動前に `OBD2MCP_ENABLE_CLEAR=1` を設定し、`confirm` 引数を true にしたうえで、別途表示されるMCP確認フォームで承認してください。Claude Desktopの拡張機能とClaude Codeのプラグインにはこの設定がなく、フォーム確認に非対応のクライアントでも実車の消去はできません。確認が人に提示されることはクライアントに依存し、サーバー側では承認者の本人確認はできません。モックでは消去をテストできます。
- **ツールの注釈。** 読み取りツールは読み取り専用、`clear_dtcs` は破壊的な操作として注釈しているため、MCPクライアントが表示や確認の方法を区別できます。注釈は目安であり、上記の保護に代わるものではありません。
- **応答の制限。** 複数の制御ユニット（エンジンと自動変速機など）が応答する車では、故障コードをすべてのユニットから、そのほかの値をエンジンのユニットから読み取ります。どのユニットの応答か、どれがエンジンかが分からない場合は、推測せずにエラーを返します（[詳しく](./docs/troubleshooting.md#おおむね2008年より前の車古い通信規格)）。ディーゼルエンジンには専用のレディネスモニターがあります。おおむね2007年より前のディーゼル車は、ガソリン車と同じ名前のモニターを返します。どちらのエンジンか車の応答から分からないときは、`engine_type` を `null`（不明）とします。VINや車台番号が完全に読めないときはエラーとし、番号は出さずに応答の形だけを示します。
- **診断の支援であって、判決ではありません。** コードが示すのは「異常が見つかった検査」です。「壊れた部品」とはかぎりません。お金を使う前に物理テストで確定させ、安全系(ブレーキ、燃料、SRS、高電圧)はプロに任せてください。
- 運転しながらAIとやり取りしないでください。読み取りは停車中に。
- **安全やセキュリティに関わる問題を見つけたら、** 公開Issueではなく[SECURITY.md](./SECURITY.md#日本語)の手順で非公開で報告してください。

## プライバシーポリシー

obd2-mcpはあなたのパソコンの中で動き、作者にも、ほかのサーバーにも何も送りません。つないだAIアプリ（Claudeなど）は、読み取った内容を受け取り、あなたのメッセージと同じようにAIのサービスへ送ります。レポートが保存されるのは、保存先のフォルダを選んだときだけです。[何を読み、誰に渡り、何を保存するか](./PRIVACY.md#日本語)。

## 開発

[ソースからビルド](#ソースからビルドする方法)したあとに使えます。

```bash
npm test        # ビルドし、模擬車両ですべてのテストを実行
npm run test:package  # 配布用tarballを別環境へインストールして検証
npm run build:mcpb    # Claude Desktop拡張機能を build/mcpb に準備（docs/releasing.md 参照）
node dist/index.js --help  # コマンドラインのオプションと環境変数の一覧
```

模擬車両はELM327プロトコルレベルで応答するため、テストはパース系全体(マルチフレームのVIN応答含む)を通ります。

同じコードを使って、ブラウザーのページから、サーバーもNode.jsもなしで車を読むこともできます（[方法](./docs/browser.md#日本語)、実験的）。

## ロードマップ

現在のリリース状況、今後の改善案、参加方法は[開発ロードマップ](./docs/roadmap.ja.md)をご覧ください。優先順位は利用者の声に応じて見直し、公開時期は確約していません。

## プロジェクトを応援する

- **質問や感想：** [Discussions](https://github.com/shoka-jp/obd2-mcp/discussions)へどうぞ。[初めて使った感想](https://github.com/shoka-jp/obd2-mcp/issues/new?template=first-experience.yml)も送れます（GitHub上で公開されます）。日本語・英語・スペイン語を歓迎します。
- **不具合の報告：** [Issue](https://github.com/shoka-jp/obd2-mcp/issues)に、アダプタの種類、OS、接続方法、期待した結果と実際の結果を書いてください。ログから車台番号などの個人情報を取り除いてください。
- **開発への参加：** [初めての方向けIssue](https://github.com/shoka-jp/obd2-mcp/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22)から選べます。[貢献ガイド](./CONTRIBUTING.md#日本語)もご覧ください。
- **応援：** リポジトリにStarを付ける、必要としている人に紹介する、[開発者をフォロー](https://github.com/shoka-jp)する、[GitHub Sponsors](https://github.com/sponsors/shoka-jp)で支援する、のどれも励みになります。

## ライセンス

[MIT](./LICENSE) © 2026 Sho Kamakura
