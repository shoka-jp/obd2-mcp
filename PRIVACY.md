# Privacy / プライバシー

[English](#english) | [日本語](#日本語)

## English

**obd2-mcp runs on your computer and sends nothing to its author or to any other server.** It has no account, no tracking and no usage statistics.

- **What it reads:** what you ask for, from your car through your adapter: trouble codes, sensor values, self-tests, the voltage. The VIN or chassis number is read only when you or your AI app asks for it (`read_vin`); reports do not contain it.
- **Who gets it:** the AI app that you connected, for example Claude. The app sends the readings to its AI service like your own messages, and that service's terms and settings apply. Without an AI app (`--demo`, `--check`, `--report`), the readings stay on your computer.
- **What it stores:** nothing, unless you ask for it. In a report folder that you choose, or with `--report --save`, it saves the reports of your real car. With `--check --record`, it writes what the adapter and the car have said into a file: trouble codes, sensor values, and the names and software numbers of the control modules, but no VIN or chassis number, port or address. You can read and delete all of these files.
- **What it connects to:** your adapter by USB, Bluetooth or WiFi. When you ask it to find a WiFi adapter, it tries the usual addresses of such adapters in the network your computer is in. Installing or updating downloads the package from GitHub (and, with `npx` or `npm`, other packages from npm).
- **What you share yourself:** remove the VIN or chassis number, the licence plate and names before you publish a report.

Questions: [open an issue](https://github.com/shoka-jp/obd2-mcp/issues). If something identifies people or cars where it should not, please [report it privately](https://github.com/shoka-jp/obd2-mcp/security/advisories/new).

## 日本語

**obd2-mcpはあなたのパソコンの中で動き、作者にも、ほかのサーバーにも何も送りません。** 会員登録も、追跡も、利用状況の収集もありません。

- **読むもの：** あなたが頼んだものを、アダプタを通して車から読みます。故障コード、センサーの値、自己診断、電圧です。VINや車台番号は、あなたかAIアプリが求めたときだけ読みます（`read_vin`）。レポートには含めません。
- **渡す相手：** あなたがつないだAIアプリ（Claudeなど）です。アプリは、あなたのメッセージと同じように、読み取った内容をAIのサービスに送ります。そのサービスの規約と設定が適用されます。AIアプリを使わない場合（`--demo`、`--check`、`--report`）は、あなたのパソコンの中だけです。
- **保存するもの：** あなたが頼まない限り、何も保存しません。レポート用のフォルダを選ぶか、`--report --save` を使うと、実車のレポートをそこに保存します。`--check --record` では、アダプタと車が返した内容（故障コード、センサーの値、制御ユニットの名前とソフトウェアの番号）をファイルに書き残します。VINや車台番号、ポート名、アドレスは含みません。どのファイルも、自分で読むことも消すこともできます。
- **つなぐ相手：** USB・Bluetooth・WiFiのアダプタです。WiFiアダプタを探すよう頼むと、パソコンがつながっているネットワークの中で、よく使われるアダプタのアドレスを試します。インストールや更新のときは、GitHubから（`npx` や `npm` ではnpmからも）パッケージをダウンロードします。
- **自分で公開するとき：** レポートを人に見せる前に、VINや車台番号、ナンバー、名前を消してください。

質問は[Issue](https://github.com/shoka-jp/obd2-mcp/issues)へどうぞ。人や車を特定できる情報が、あるはずのない所に出ていたら、[非公開でお知らせください](https://github.com/shoka-jp/obd2-mcp/security/advisories/new)。
