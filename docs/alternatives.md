# Choosing an OBD-II MCP server / OBD-II の MCP サーバーの選び方

[English](#english) | [日本語](#日本語)

Several open-source MCP servers let an AI assistant read a car through its OBD-II port. This page says where obd2-mcp fits and where another project may suit you better. The notes on other projects come from their own READMEs and repository descriptions in early December 2026 (a section gives its own date where it has one); this project has not run them. Check each project for its current state.

AI アシスタントが OBD-II ポート経由で車のデータを読めるようにするオープンソースの MCP サーバーは、ほかにもあります。このページでは、obd2-mcp が向いている場合と、ほかのプロジェクトのほうが合う場合を説明します。ほかのプロジェクトについての記述は、2026 年 12 月上旬時点（日付を記した節はその日付時点）の各プロジェクト自身の README とリポジトリの説明に基づくもので、このプロジェクトでは動かして確認していません。最新の状況は各プロジェクトで確認してください。

## English

### What obd2-mcp is

- **Node.js, no Python.** Install it in Claude Desktop from one `.mcpb` file or in Claude Code as a plugin, or register the release package with `npx` in other MCP clients ([install](../README.md#install)).
- **Starts with a simulated car.** Eight mock scenarios (for example a catalyst code, a misfire, a recently cleared car and a diesel) let you try every tool before buying an adapter ([try the mock](./try-mock.md)).
- **Read-only by default.** There is no tool for sending arbitrary commands. Clearing codes is off for real cars unless you enable it and approve a confirmation ([safety and scope](../README.md#safety-and-scope)).
- **Standard OBD-II services.** Stored, pending and permanent codes, the freeze frame, live sensors, readiness monitors, the car's own self-test results (Mode 06), module information (Mode 09) and the VIN, through twenty tools and six guided prompts.
- **Reports for people.** A diagnostic report in readable English or Japanese to hand to a workshop, and a comparison of two reports (before and after a repair or a test drive).
- **Adapters:** ELM327-compatible USB, Bluetooth serial (Classic) and WiFi adapters ([which kind](./adapters.md)).

### What obd2-mcp does not do

- **It has not been verified on a real vehicle or adapter by the project yet.** Tests run against the mock vehicle. Reports from users are collected in [reported setups](./compatibility.md).
- **No tested support for Bluetooth LE-only adapters.** Since v0.10.0 there is an [experimental connection](./adapters.md#bluetooth-le-only-adapters-experimental) that needs an extra package and has not been tried with a real adapter; the Claude Desktop extension and the Claude Code plugin cannot use it.
- **No manufacturer-specific or UDS diagnostics.** It reads the standard, emissions-related OBD-II services only, so it does not read ABS, airbag or body-module codes.
- **No bundled trouble-code meanings.** For each code it tells the system, whether SAE or the manufacturer defines it and, for well-known SAE ranges, the area the range covers; the explanation comes from the AI assistant, for example with [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills).

### Other open-source servers

| Project | Runs on | What its README or description highlights |
|---|---|---|
| [petrpatek/obd2-mcp-server](https://github.com/petrpatek/obd2-mcp-server) | Python 3.10+ (python-obd) | Seven tools, including listing modules and explaining a code. Describes pairing and use with a Vgate vLinker FD over Bluetooth on macOS, and a 2010 Ford Focus. Calls itself an early alpha. |
| [ayhammouda/obd-mcp-server](https://github.com/ayhammouda/obd-mcp-server) | Python 3.11+ | Safety-first and read-only, starts with a simulator, optional ELM327 adapter, extensible UDS profiles. Calls itself pre-release. |
| [janspoerer/mcp_obd_ii](https://github.com/janspoerer/mcp_obd_ii) | Python 3.10+ | Reads single PIDs or batches, lists supported PIDs, reads trouble codes, detects port, baud rate and protocol, and has a mock mode. |
| [iamsyc/obd-mcp-server](https://github.com/iamsyc/obd-mcp-server) | Python | Made for the OpenMinis agent on a phone: ELM327 over Bluetooth LE (VLinker MC+), also directly from a macOS laptop, with data collection while driving. README in Chinese. |
| [farzadnadiri/peykan](https://github.com/farzadnadiri/peykan) | Python 3.10+ (`pip install peykan`) | Works on the CAN bus through python-can (a virtual bus by default, optional SocketCAN on Linux): raw frames, DBC decoding, OBD-II, UDS over ISO-TP and SAE J1939. Has a built-in ECU simulator with fault scenarios, recorded-log analysis, and describes a read-only-by-default transmit policy for real hardware. |
| [harrisonfaulkner/canbus-mcp](https://github.com/harrisonfaulkner/canbus-mcp) | Python 3.11+, macOS or Windows | For reverse engineering a CAN bus with a PEAK PCAN-USB interface: captures frames, compares snapshots to find what changed, names signals, and imports and exports DBC files. Also checks and reads standard OBD-II PIDs, and has a tool that sends a raw OBD-II request. Installed from a clone into a Python virtual environment. |
| [mbohaychuk/OBD-II-MCP-Server](https://github.com/mbohaychuk/OBD-II-MCP-Server) | Python 3.11+ (`uv`, python-OBD) | Reads codes, the freeze frame, live data and readiness monitors through an ELM327 adapter (USB, Bluetooth serial or WiFi), tested against an ELM327 emulator. Bundles a trouble-code description database, records a timed session of sensor readings, and looks up the VIN, recalls and complaints with the public NHTSA services (a network request, US data). Has a tool that clears codes, described as asking for confirmation in the MCP client first and refusing if the client cannot ask. Its README (as read on 2026-12-03) reports one real-vehicle run, a 2015 Ford F-150, with older protocols and Bluetooth still pending. v0.1.0, Apache-2.0. |
| [noahtuckernt999/obd-ii-mcp](https://github.com/noahtuckernt999/obd-ii-mcp) | Python 3.11+ (`uv`), instructions for Windows | Read-only server plus a Streamlit dashboard for a paired Bluetooth ELM327 adapter on a Windows COM port: codes, live data, supported-PID discovery, sampling for charts, and recording sessions to files that can be replayed without the car. Also describes a read-only probe and an allow-listed read of UDS identity data on the engine ECU. Clearing codes is deliberately not implemented, as its README puts it on 2026-12-03. v0.1.0, MIT. |
| [joelcanepa/OBD2-mcp](https://github.com/joelcanepa/OBD2-mcp) | Python 3.10+ (python-obd), instructions for Windows | Six tools for a paired classic Bluetooth ELM327 adapter on a serial port (a Windows outgoing COM port in its instructions): connection status, the sensors the car supports, sensor values, stored and pending codes, vehicle information, and a tool that clears codes only when called with `confirm: true`. Has a simulation mode with generated data that needs no adapter or car, and runs over stdio or as a local Streamable HTTP server without authentication, which its README says not to expose beyond the computer. Its README (as read on 2026-12-06) says Bluetooth LE-only adapters frequently cannot be used. v0.1.0 in its `pyproject.toml`, no license file. |
| [eusef/obdlink-cx-mcp](https://github.com/eusef/obdlink-cx-mcp) | Python 3.11+, macOS; a Claude Desktop extension (`.mcpb`) for Apple silicon Macs | Written for one adapter, the OBDLink CX, over Bluetooth LE; its README says other adapters are not supported, and that Linux and Windows are untested. Reads codes, the freeze frame, live data and vehicle information, has a built-in simulator, and writes everything sent and received to a local log (which, it notes, contains the VIN). Read-only by default: manufacturer (UDS) reads from one module at a time, clearing codes (two steps with a confirmation) and a filtered raw command tool are each off until an environment variable enables them, and it describes no write, coding, reset or actuator service in any mode. Its README (as read on 2026-12-26) reports one real car, a 2017 Audi Q7, read from Claude Code, and says no car was read through the extension. v0.1.0, MIT. |

### Servers that use a cloud service instead of an adapter

The projects above, like obd2-mcp, talk to the car itself: an adapter or CAN interface in the diagnostic port, connected to your computer or phone. A second kind of MCP server does not connect to your car at all, or reaches it through a company's cloud. You sign up with that service, give the server an API key or sign in with OAuth, and the data comes from the service's servers. Examples, as their own repository descriptions put it on 2026-12-02: [carvectorio/carvector-mcp](https://github.com/carvectorio/carvector-mcp) (vehicle specifications, US federal recalls and a trouble-code reference; it does not read your car) and [digitalhen/bouncie-mcp](https://github.com/digitalhen/bouncie-mcp) (location, trips, diagnostics and fuel data from a Bouncie tracker that stays plugged into the car and reports to Bouncie's cloud). MCP catalogues also list servers built on connected-car APIs such as Smartcar, which reach the car through the manufacturer's online account. This project has not run any of them.

The two kinds answer different questions. A cloud service can cover a car you are not sitting in, a trip history, or recall and specification lookups; what it offers, what it costs, which regions and makes it covers and what it does with your data are set by that service, so read its terms. A direct connection reads what the car's own computers report right now, without a cloud service for the car (your AI client usually still needs the internet), and needs you, the adapter and the car in the same place.

### Servers that read the car through a phone app

A third kind sits between the two: the adapter is paired with a phone app, and the MCP server passes the assistant's requests to that app. The examples below are described as their own pages put it on 2026-12-03; this project has not run either of them.

- [AI ELM](https://github.com/anetesa/aielm-mcp) is a remote MCP server for the AI ELM phone app, which talks to an ELM327 adapter over Bluetooth LE or Wi-Fi. Its README and catalogue listing describe it as read-only (fault codes, freeze frame, readiness, live data, recordings and saved reports), with sign-in to an AI ELM account, a paid subscription for access to the car, and a fault-code catalogue that is free without sign-in. Requests go through that service's server, and the phone has to stay connected to the car.
- [vehicleai-mcp](https://pypi.org/project/vehicleai-mcp/) (Python 3.10+, `pip install vehicleai-mcp`) belongs to the VehicleAI iOS app. Its PyPI page describes a bridge inside the app that the server reaches over the local network or Tailscale with a token, for live readings, codes, the freeze frame and the VIN, plus trip history and per-vehicle baselines from a file the app exports when the phone is not reachable. The page says there is no cloud service and no account.

Compared with obd2-mcp, this shape can use a Bluetooth LE adapter and keeps the phone as the device next to the car. In exchange you depend on that app: its price, the phones it runs on, what it was tested with and what it does with your data.

Two more projects put the pieces together differently. They are described as their own READMEs put it on 2026-12-04; this project has not run either of them.

- [ObdScanner](https://github.com/ogarciabrena/ObdScanner) (MIT, README in Spanish) is an Android app that records trips from a Bluetooth ELM327 adapter and uploads them to a Supabase project you create yourself. It has no MCP server of its own: the README points the assistant at Supabase's MCP server, in read-only mode, so the assistant queries recorded trips in that database and does not talk to the car. The README lists reading and clearing trouble codes as a feature of the app itself.
- [Vehicle Diagnostic Assistant](https://huggingface.co/spaces/MCP-1st-Birthday/Vehicle-Diagnostic-Assistant) (MIT, a hackathon entry on Hugging Face Spaces) describes an MCP server that runs on the OBD-II device itself, with tools for system status, sending ELM327 and OBD-II requests and reading back the history of collected PIDs, next to an agent that decodes the answers. The README says the hosted demo connects to a simulator, and it does not say whether the requests an assistant can send are limited.

### A Claude Code plugin instead of an MCP server

Not everything that lets an assistant read a car is an MCP server. [danielrosehill/Claude-OBD-Diagnostics-Plugin](https://github.com/danielrosehill/Claude-OBD-Diagnostics-Plugin) (`obd-diagnostics`, MIT) is a plugin for Claude Code: skills, two slash commands and a Python script (python-OBD) that capture a reading from an ELM327-class adapter into JSON files, kept in a repository you own for each vehicle, and then decode codes, diagnose from symptoms and plan maintenance from those files. As its README puts it on 2026-12-03, it is a work in progress at v0.1.0, its capture script has never been run against a vehicle (only its dry run), and it deliberately does not clear codes. This project has not run it.

The shape differs from obd2-mcp in two ways. It works in Claude Code only, while obd2-mcp works in any MCP client. And it keeps a history of readings as files per vehicle, while obd2-mcp reads the car live during the conversation and keeps reports only if you set a folder for them.

### A standalone program that calls the AI itself

[speed785/open-mechanic](https://github.com/speed785/open-mechanic) (Python 3.11+, MIT) is not an MCP server and does not need an MCP client. As its README puts it on 2026-12-03, it is a program you install from a clone with `pip`: it reads live sensors and fault codes from a USB adapter through python-obd (it recommends an OBDLink EX and says generic ELM327 USB adapters also work for standard OBD-II data), sends them to Claude with an Anthropic API key that you put in its settings, and returns a structured diagnosis with a severity, likely causes, repair steps and a cost estimate. It lists a read-only command-line menu, a one-shot diagnosis script and a local read-only web API as available now, and a web dashboard as planned. This project has not run it.

The difference from obd2-mcp is which program talks to the model. open-mechanic makes the API call itself, so it needs an API key of your own, with usage charged to that key, and the answer comes back in its own fixed format. obd2-mcp makes no AI calls: it hands the readings to the AI client you already use, and you keep asking questions in that conversation.

### Phone apps that explain codes with AI

If you want an AI to explain a check-engine light, a phone app may be the first thing you find. App stores list many apps that pair an ELM327-style adapter with an AI explanation of the codes. Going by their store listings on 2026-12-02, they usually run on the phone alone, many accept Bluetooth LE adapters, and many unlock features with an in-app purchase or a subscription. Which AI answers, which cars and adapters the app was tested with, and what it does with your data are set by each app. This project has not tried any of them, so no app is named here.

obd2-mcp has a different shape. It is free and open source, runs on a computer, and hands the readings to the AI client you already use, so you can ask follow-up questions in the same conversation, save a report for a workshop and compare it with a later one. In exchange it needs a computer next to the car, some setup in that AI client, and an adapter that is not Bluetooth LE only. What leaves your computer is whatever your AI client sends to its own model.

### Which one to pick

- **You want the shortest path to a first answer, with no Python and no car yet:** obd2-mcp.
- **You use Claude Desktop and prefer installing one file:** obd2-mcp.
- **You want a report in English or Japanese to hand to a workshop, or a used-car and inspection walkthrough:** obd2-mcp.
- **You already work in Python, or want to build on python-obd:** one of the Python servers above.
- **You want code descriptions bundled with the server, or a dashboard and recorded sessions to look at without the car:** obd2-mcp has neither (`--record` only keeps one check or report, to look into a problem); look at OBD-II-MCP-Server (bundled descriptions) or obd-ii-mcp (dashboard and replay), and at what each README says has been tested.
- **You have a CAN interface instead of an ELM327 adapter, or work with heavy-duty J1939 or recorded CAN logs:** obd2-mcp does not cover that; look at Peykan, or at canbus-mcp if you are reverse engineering an unknown bus with a PCAN-USB interface.
- **You work only in Claude Code and want each vehicle's readings kept as JSON files in a repository:** look at the obd-diagnostics plugin, and at what its README says has been tested.
- **You want one program that reads the car and asks the model itself, without an MCP client, and you have an API key:** look at open-mechanic, and at what its README says is available now.
- **Your adapter is Bluetooth LE only:** obd2-mcp's support is experimental and untested with real adapters; look at a project that already connects over BLE, for example obdlink-cx-mcp if the adapter is an OBDLink CX and you use a Mac.
- **You already read your car with a phone app and want the same readings in your AI client:** check whether that app has its own MCP server, as AI ELM and VehicleAI describe, and what it costs.
- **You want to read codes with a phone alone, without a computer:** in Chrome on Android, [the page in the browser](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) of the companion project does it with the reading code of obd2-mcp. It is an experiment that nobody has tried with a real adapter yet, and it cannot work on an iPhone. Otherwise look at a phone app, and check its price, what it was tested with and its privacy policy.
- **You need UDS or manufacturer-specific data:** obd2-mcp does not provide it; look at a project that describes that support, and check what it has verified.
- **You want recall or specification lookups, or data from a car you are not next to:** obd2-mcp does not do that; look at a cloud-service server, and at that service's terms and privacy policy.

Whichever you choose, read with the vehicle parked, treat codes as failed tests and not failed parts, and leave safety-critical work (brakes, fuel, SRS, high voltage) to professionals.

This page compares ways to read the car. For the skills that help an AI assistant explain what was read, the companion project [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) has its own page on [how it differs from other automotive skill collections](https://github.com/shoka-jp/automotive-ai-skills/blob/main/docs/alternatives.md).

Is something here wrong or out of date? Please [open an issue](https://github.com/shoka-jp/obd2-mcp/issues/new/choose).

## 日本語

### obd2-mcp の特徴

- **Node.js で動き、Python は不要です。** Claude Desktop には `.mcpb` ファイル 1 つで、Claude Code にはプラグインとして入れられ、ほかの MCP クライアントにはリリースパッケージを `npx` で登録できます（[インストール](../README.ja.md#インストール)）。
- **最初は模擬車両で動きます。** 8 つのモックシナリオ（触媒のコード、失火、コードを消した直後の車、ディーゼルなど）があり、アダプタを買う前にすべてのツールを試せます（[モックで試す](./try-mock.md#日本語)）。
- **既定は読み取りのみです。** 任意のコマンドを送るツールはありません。実車のコード消去は、有効化したうえで確認を承認しない限り無効です（[安全設計とスコープ](../README.ja.md#安全設計とスコープ)）。
- **標準の OBD-II サービスに対応します。** 記録・保留・消去しても残るコード、フリーズフレーム、ライブセンサー、レディネスモニター、車の自己診断結果（Mode 06）、モジュール情報（Mode 09）、VIN を、20 のツールと 6 つのガイド付きプロンプトで読めます。
- **人に渡せるレポートを作れます。** 整備工場に渡せる日本語・英語の診断レポートと、2 つのレポートの比較（修理や試走の前後）ができます。
- **アダプタ:** ELM327 互換の USB、Bluetooth シリアル（Classic）、WiFi（[選び方](./adapters.md#日本語)）。

### obd2-mcp にできないこと

- **プロジェクトとして実車・実アダプタでの検証はまだできていません。** テストは模擬車両に対して行っています。利用者からの報告は[動作報告のあった環境](./compatibility.md#日本語)にまとめています。
- **Bluetooth LE 専用のアダプタは、動作を確認できていません。** v0.10.0 から[実験的な接続機能](./adapters.md#bluetooth-le専用アダプタ実験的)がありますが、追加パッケージが必要で、実際のアダプタでは未検証です。Claude Desktop 拡張機能と Claude Code のプラグインでは使えません。
- **メーカー固有の診断や UDS には対応していません。** 排ガス関連の標準 OBD-II サービスだけを読むので、ABS・エアバッグ・ボディ系モジュールのコードは読めません。
- **故障コードの意味は内蔵していません。** コードごとに、どの系統か、SAE とメーカーのどちらが意味を定めているか、SAE のよく知られた範囲ではその範囲が属する分野を返します。説明は AI アシスタントが行います（[automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) と組み合わせるなど）。

### ほかのオープンソースのサーバー

| プロジェクト | 動作環境 | README や説明で挙げられている特徴 |
|---|---|---|
| [petrpatek/obd2-mcp-server](https://github.com/petrpatek/obd2-mcp-server) | Python 3.10 以上（python-obd） | モジュールの一覧やコードの説明を含む 7 つのツール。macOS で Vgate vLinker FD を Bluetooth でペアリングして使う手順と、2010 年式 Ford Focus での利用が書かれています。初期のアルファ版とされています。 |
| [ayhammouda/obd-mcp-server](https://github.com/ayhammouda/obd-mcp-server) | Python 3.11 以上 | 安全重視・読み取り専用。シミュレーターから始められ、ELM327 アダプタは任意、UDS プロファイルで拡張できます。プレリリースとされています。 |
| [janspoerer/mcp_obd_ii](https://github.com/janspoerer/mcp_obd_ii) | Python 3.10 以上 | PID を 1 つずつ、またはまとめて読み、対応 PID の一覧、故障コードの読み取り、ポート・ボーレート・プロトコルの自動検出、モックモードがあります。 |
| [iamsyc/obd-mcp-server](https://github.com/iamsyc/obd-mcp-server) | Python | スマホの OpenMinis エージェント向け。Bluetooth LE の ELM327（VLinker MC+）に対応し、macOS のノートパソコンからも直接つなげ、走行中のデータ収集ができます。README は中国語です。 |
| [farzadnadiri/peykan](https://github.com/farzadnadiri/peykan) | Python 3.10 以上（`pip install peykan`） | python-can を通じて CAN バスを直接扱います（既定は仮想バス、Linux では SocketCAN も可）。生のフレーム、DBC によるデコード、OBD-II、ISO-TP 上の UDS、SAE J1939 に対応。故障シナリオ付きの ECU シミュレーターと記録済みログの解析があり、実機では既定で読み取り専用とする送信ポリシーが説明されています。 |
| [harrisonfaulkner/canbus-mcp](https://github.com/harrisonfaulkner/canbus-mcp) | Python 3.11 以上、macOS または Windows | PEAK PCAN-USB インターフェースで CAN バスを解析（リバースエンジニアリング）するためのサーバー。フレームの記録、スナップショットの比較による変化の検出、信号への名前付け、DBC ファイルの読み込みと書き出しができます。標準の OBD-II PID の対応確認と読み取りもでき、生の OBD-II リクエストを送るツールがあります。クローンして Python の仮想環境に入れて使います。 |
| [mbohaychuk/OBD-II-MCP-Server](https://github.com/mbohaychuk/OBD-II-MCP-Server) | Python 3.11 以上（`uv`、python-OBD） | ELM327 アダプタ（USB、Bluetooth シリアル、WiFi）経由で、コード、フリーズフレーム、ライブデータ、レディネスモニターを読みます。テストは ELM327 のエミュレーターに対して行われています。故障コードの説明データベースを同梱し、時間を決めてセンサー値を記録でき、VIN・リコール・苦情を米国 NHTSA の公開サービスで調べます（外部への通信が発生し、米国のデータです）。コードを消去するツールがあり、MCP クライアント上で確認を求めてから実行し、クライアントが確認を出せない場合は実行しないと説明されています。README（2026-12-03 時点）には実車での確認が 1 台（2015 年式 Ford F-150）とあり、古いプロトコルと Bluetooth は未確認とされています。v0.1.0、Apache-2.0。 |
| [noahtuckernt999/obd-ii-mcp](https://github.com/noahtuckernt999/obd-ii-mcp) | Python 3.11 以上（`uv`）、手順は Windows 向け | 読み取り専用のサーバーと Streamlit のダッシュボード。Windows の COM ポートとして見える、ペアリング済みの Bluetooth ELM327 アダプタを使います。コード、ライブデータ、対応 PID の検出、グラフ用のサンプリング、車なしで再生できるファイルへの記録ができます。エンジン ECU の UDS 識別データについて、読み取り専用の確認と、許可リストにあるものだけの読み取りも説明されています。コード消去は意図的に実装していないと README（2026-12-03 時点）に書かれています。v0.1.0、MIT。 |
| [joelcanepa/OBD2-mcp](https://github.com/joelcanepa/OBD2-mcp) | Python 3.10 以上（python-obd）、手順は Windows 向け | ペアリング済みのクラシック Bluetooth の ELM327 アダプタをシリアルポート（手順では Windows の発信 COM ポート）経由で使う 6 つのツール。接続状態、車が対応しているセンサーの一覧、センサー値、保存済み・保留中のコード、車両情報を読み、コードを消去するツールは `confirm: true` を付けて呼んだときだけ実行すると説明されています。アダプタも車も不要な、生成データによるシミュレーションモードがあります。stdio のほか、認証のないローカルの Streamable HTTP サーバーとしても動かせ、README はそのパソコンの外に公開しないよう注意しています。README（2026-12-06 時点）には、Bluetooth LE 専用のアダプタは多くの場合使えないとあります。`pyproject.toml` では v0.1.0、ライセンスファイルはありません。 |
| [eusef/obdlink-cx-mcp](https://github.com/eusef/obdlink-cx-mcp) | Python 3.11 以上、macOS。Apple シリコンの Mac 向けに Claude Desktop 拡張機能（`.mcpb`）あり | OBDLink CX という 1 つのアダプタ専用で、Bluetooth LE で接続します。README には、ほかのアダプタには対応しておらず、Linux と Windows は未確認とあります。コード、フリーズフレーム、ライブデータ、車両情報を読み、シミュレーターを内蔵し、送受信した内容をすべて手元のログに記録します（ログには VIN が含まれると注記されています）。既定は読み取りのみです。メーカー固有（UDS）の読み取り（1 回に 1 つのモジュール宛て）、コードの消去（2 段階で確認あり）、絞り込んだ生コマンドのツールは、それぞれ環境変数で有効にするまで無効で、書き込み・コーディング・リセット・アクチュエーターのサービスはどのモードにも無いと説明されています。README（2026-12-26 時点）には、実車での確認は 1 台（2017 年式 Audi Q7、Claude Code から）で、拡張機能経由では車を読んでいないとあります。v0.1.0、MIT。 |

### アダプタではなくクラウドサービスを使うサーバー

上の各プロジェクトは、obd2-mcp と同じく車そのものと通信します。診断ポートに挿したアダプタや CAN インターフェースを手元のパソコンやスマホにつなぐ方式です。これとは別に、車に直接つながない、または事業者のクラウドを経由して車のデータを取得する MCP サーバーがあります。そのサービスに登録し、API キーを設定するか OAuth でログインして使い、データはサービス側のサーバーから届きます。例（2026-12-02 時点の各リポジトリの説明による）: [carvectorio/carvector-mcp](https://github.com/carvectorio/carvector-mcp)（車両スペック、米国連邦のリコール、故障コードのリファレンス。手元の車は読みません）、[digitalhen/bouncie-mcp](https://github.com/digitalhen/bouncie-mcp)（車に挿したままにする Bouncie のトラッカーが Bouncie のクラウドに送る位置・走行履歴・診断・燃料のデータ）。MCP のカタログには、Smartcar のようなコネクテッドカー API を使うサーバーも掲載されています。こちらはメーカーのオンラインアカウント経由で車にアクセスします。いずれも、このプロジェクトでは動かして確認していません。

この 2 種類は、答えられる質問が違います。クラウドサービス型は、そばにいない車の状態、走行履歴、リコールやスペックの検索を扱えます。何ができるか、料金、対応地域と対応メーカー、データの扱いはそのサービスが決めるので、利用規約を確認してください。直接つなぐ型は、車のコンピューターがいま報告している内容を、車向けのクラウドサービスなしで読みます（AI クライアントには、ふつうインターネットが必要です）。人とアダプタと車が同じ場所にある必要があります。

### スマホアプリ経由で車を読むサーバー

上の 2 種類の中間にあたる方式もあります。アダプタはスマホアプリとつながり、MCP サーバーは AI アシスタントからの要求をそのアプリに中継します。以下の例は 2026-12-03 時点の各ページの説明によるもので、このプロジェクトではどちらも動かして確認していません。

- [AI ELM](https://github.com/anetesa/aielm-mcp) は、AI ELM というスマホアプリ向けのリモート MCP サーバーです。アプリが Bluetooth LE または Wi-Fi の ELM327 アダプタと通信します。README とカタログの掲載文では、読み取り専用（故障コード、フリーズフレーム、レディネス、ライブデータ、記録、保存済みレポート）で、AI ELM のアカウントでのサインインと、車へのアクセスには有料のサブスクリプションが必要とされ、故障コードのカタログはサインインなしで無料とされています。要求はそのサービスのサーバーを経由し、スマホを車につないだままにしておく必要があります。
- [vehicleai-mcp](https://pypi.org/project/vehicleai-mcp/)（Python 3.10 以上、`pip install vehicleai-mcp`）は、VehicleAI という iOS アプリ用です。PyPI のページによると、アプリ内のブリッジにローカルネットワークまたは Tailscale 経由でトークンを使って接続し、ライブの読み取り、コード、フリーズフレーム、VIN を扱います。スマホに届かないときは、アプリが書き出したファイルから走行履歴や車ごとの基準値を読みます。クラウドサービスもアカウントも無いと書かれています。

obd2-mcp と比べると、この方式は Bluetooth LE のアダプタを使え、車のそばに置く機器はスマホで済みます。その代わり、料金、対応するスマホ、確認済みの車種・アダプタ、データの扱いは、そのアプリ次第です。

部品の組み合わせ方が異なるプロジェクトも 2 つあります。以下は 2026-12-04 時点の各 README の説明によるもので、このプロジェクトではどちらも動かして確認していません。

- [ObdScanner](https://github.com/ogarciabrena/ObdScanner)（MIT、README はスペイン語）は、Bluetooth の ELM327 アダプタから走行を記録し、自分で作成した Supabase のプロジェクトに送る Android アプリです。専用の MCP サーバーはありません。README では Supabase の MCP サーバーを読み取り専用で使う設定が案内されており、AI アシスタントはそのデータベースにある走行記録を調べるだけで、車とは通信しません。故障コードの読み取りと消去は、アプリ自体の機能として挙げられています。
- [Vehicle Diagnostic Assistant](https://huggingface.co/spaces/MCP-1st-Birthday/Vehicle-Diagnostic-Assistant)（MIT、Hugging Face Spaces 上のハッカソン応募作）は、OBD-II 機器そのものの上で動く MCP サーバーと説明されています。ツールは、システムの状態、ELM327 と OBD-II の要求の送信、収集した PID の履歴の取得で、応答を解読するエージェントが組み合わされています。README によると、公開されているデモの接続先はシミュレーターです。AI アシスタントが送れる要求に制限があるかどうかは書かれていません。

### MCP サーバーではなく Claude Code のプラグイン

AI アシスタントが車を読めるようにするものは、MCP サーバーだけではありません。[danielrosehill/Claude-OBD-Diagnostics-Plugin](https://github.com/danielrosehill/Claude-OBD-Diagnostics-Plugin)（`obd-diagnostics`、MIT）は Claude Code 用のプラグインです。スキル、2 つのスラッシュコマンド、Python のスクリプト（python-OBD）で構成され、ELM327 系のアダプタから読み取った内容を JSON ファイルにして、車ごとに自分で持つリポジトリに保存し、そのファイルをもとにコードの解読、症状からの診断、整備計画の作成を行います。2026-12-03 時点の README によると、v0.1.0 の開発途中で、読み取りスクリプトは実車で一度も実行されておらず（ドライランのみ）、コードの消去は意図的に実装していないとされています。このプロジェクトでは動かして確認していません。

obd2-mcp との違いは 2 つあります。このプラグインは Claude Code でだけ動きますが、obd2-mcp はどの MCP クライアントでも使えます。また、このプラグインは読み取り結果を車ごとのファイルとして蓄積しますが、obd2-mcp は会話の中でその場で車を読み、保存用のフォルダを設定したときだけレポートを残します。

### AI を自分で呼び出す単体のプログラム

[speed785/open-mechanic](https://github.com/speed785/open-mechanic)（Python 3.11 以上、MIT）は MCP サーバーではなく、MCP クライアントも必要ありません。2026-12-03 時点の README によると、クローンして `pip` で入れるプログラムで、python-obd を通じて USB アダプタからライブセンサーと故障コードを読み（OBDLink EX を推奨し、標準の OBD-II データなら一般的な ELM327 の USB アダプタでも動くとされています）、設定に入れた自分の Anthropic API キーで Claude に送り、重大度、考えられる原因、修理の手順、費用の目安を含む決まった形式の診断を返します。現在使えるものとして、読み取り専用のコマンドラインメニュー、1 回分の診断を行うスクリプト、ローカルで動く読み取り専用の Web API が挙げられ、Web のダッシュボードは予定とされています。このプロジェクトでは動かして確認していません。

obd2-mcp との違いは、どのプログラムがモデルと話すかです。open-mechanic は自分で API を呼び出すので、自分の API キーが必要で、利用分はそのキーに課金され、答えはそのプログラムが決めた形式で返ります。obd2-mcp は AI を呼び出しません。読み取った内容をふだん使っている AI クライアントに渡すので、その会話の中で続けて質問できます。

### 故障コードを AI が説明するスマホアプリ

「エンジン警告灯の意味を AI に説明してほしい」と思ったとき、最初に見つかるのはスマホアプリかもしれません。アプリストアには、ELM327 系のアダプタと AI によるコードの説明を組み合わせたアプリが数多く掲載されています。2026-12-02 時点の各ストアの掲載文によると、多くはスマホだけで完結し、Bluetooth LE のアダプタを使えるものが多く、アプリ内課金やサブスクリプションで機能が解放されるものが多いようです。どの AI が答えるか、どの車種・アダプタで確認されているか、データをどう扱うかは、アプリごとに決められています。このプロジェクトではいずれも試していないため、ここでは個別のアプリ名は挙げません。

obd2-mcp は形が違います。無料のオープンソースで、パソコン上で動き、読み取った内容をふだん使っている AI クライアントに渡します。同じ会話の中で続けて質問でき、整備工場に渡すレポートを保存して、後のレポートと比較できます。その代わり、車のそばにパソコンが必要で、AI クライアント側の設定が要り、Bluetooth LE 専用のアダプタは使えません。パソコンの外に出るデータは、お使いの AI クライアントが自身のモデルに送る内容です。

### どれを選ぶか

- **Python も車もまだ無い状態で、いちばん早く最初の答えを見たい:** obd2-mcp。
- **Claude Desktop を使っていて、ファイル 1 つで入れたい:** obd2-mcp。
- **整備工場に渡す日本語・英語のレポートや、中古車チェック・車検前の手順がほしい:** obd2-mcp。
- **すでに Python で作業している、または python-obd の上に作りたい:** 上の Python 製サーバーのいずれか。
- **コードの説明がサーバーに同梱されていてほしい、またはダッシュボードや、車なしで見返せるセッションの記録がほしい:** obd2-mcp にはどちらもありません（`--record` が残すのは 1 回の確認かレポートだけで、不具合を調べるためのものです）。OBD-II-MCP-Server（説明を同梱）や obd-ii-mcp（ダッシュボードと再生）を見て、それぞれの README で何が確認済みとされているかを確かめてください。
- **ELM327 アダプタではなく CAN インターフェースを使う、または大型車の J1939 や記録済みの CAN ログを扱いたい:** obd2-mcp の対象外です。Peykan を見てください。PCAN-USB インターフェースで未知のバスを解析したい場合は canbus-mcp もあります。
- **Claude Code だけで作業していて、車ごとの読み取り結果を JSON ファイルとしてリポジトリに残したい:** obd-diagnostics プラグインを見て、README で何が確認済みとされているかを確かめてください。
- **MCP クライアントを使わず、車を読んでモデルに問い合わせるところまで 1 つのプログラムで済ませたい（API キーは持っている）:** open-mechanic を見て、README で現在使えるとされている範囲を確かめてください。
- **アダプタが Bluetooth LE 専用:** obd2-mcp の対応は実験的で、実際のアダプタでは未検証です。すでに BLE で接続できるプロジェクトを見てください。アダプタが OBDLink CX で Mac を使うなら、たとえば obdlink-cx-mcp があります。
- **すでにスマホアプリで車を読んでいて、同じ内容を AI クライアントでも使いたい:** そのアプリに専用の MCP サーバーがあるか（AI ELM や VehicleAI はそう説明しています）と、料金を確認してください。
- **パソコンを使わず、スマホだけでコードを読みたい:** Android の Chrome なら、姉妹プロジェクトの[ブラウザーのページ](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html)で、obd2-mcp の読み取りのコードを使って読めます。実験中で、本物のアダプタではまだだれも試していません。iPhone では使えません。それ以外はスマホアプリを見て、料金、確認済みの車種・アダプタ、プライバシーポリシーを確認してください。
- **UDS やメーカー固有のデータが必要:** obd2-mcp にはありません。その対応を説明しているプロジェクトを見て、何が検証済みかを確認してください。
- **リコールやスペックを調べたい、またはそばにいない車のデータを見たい:** obd2-mcp の対象外です。クラウドサービス型のサーバーと、そのサービスの利用規約・プライバシーポリシーを確認してください。

どれを選ぶ場合も、読み取りは停車中に行い、コードは「不合格になったテスト」であって「壊れた部品」ではないと考え、安全に関わる作業（ブレーキ、燃料、SRS、高電圧）は専門家に任せてください。

このページは「車を読む方法」の比較です。読み取った内容を AI アシスタントが説明するためのスキルについては、姉妹プロジェクト [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) に、[ほかの自動車向け AI スキル集との違い](https://github.com/shoka-jp/automotive-ai-skills/blob/main/docs/alternatives.ja.md)をまとめたページがあります。

内容に誤りや古い点があれば、[Issue](https://github.com/shoka-jp/obd2-mcp/issues/new/choose) でお知らせください。
