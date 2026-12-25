# Privacy policy / プライバシーポリシー

[English](#english) | [日本語](#日本語)

## English

**obd2-mcp runs on your computer and sends nothing to its author or to any other server.** It has no account, no tracking and no usage statistics.

- **What it reads from the car:** what you or your AI app ask for: trouble codes, sensor values, self-tests, the voltage, the control modules with their software versions. The VIN or chassis number is read only when one of you asks for it (`read_vin`); reports do not contain it.
- **What it reads from your computer:** to find the adapter, the names of the serial ports and, in a search for a Bluetooth LE adapter, those of devices nearby that look like one.
- **Who gets it:** the AI app that you connected, for example Claude. The app sends all this to its AI service, like your own messages, and keeps it in the chat; the terms and settings of that service apply. Without an AI app (`--demo`, `--check`, `--report`), it stays on your computer.
- **What it stores:** nothing, not even a log, unless you ask for it. In a report folder that you choose, or with `--report --save`, it saves the reports of your real car. With `--record`, it writes what the adapter and the car have said into a file: trouble codes, sensor values, and the names and software numbers of the control modules, but no VIN or chassis number, port or address. You can read all of these files, and they stay until you delete them.
- **What it connects to:** only your adapter, by USB, Bluetooth or WiFi. When it searches for one, it asks the devices that look like an adapter for their name; for WiFi, these are two usual addresses (`192.168.0.10` and `192.168.0.74`) in the network your computer is in.
- **Where the program comes from:** GitHub, when you install or update it. `npm` and `npx` also get packages from npm then, and with `npx` every start asks GitHub again.
- **What you publish yourself:** remove the VIN or chassis number, the licence plate and names from a chat, a screenshot or a report first.

Questions: [open an issue](https://github.com/shoka-jp/obd2-mcp/issues). If something identifies people or cars where it should not, please [report it privately](https://github.com/shoka-jp/obd2-mcp/security/advisories/new).

## 日本語

**obd2-mcpはあなたのパソコンの中で動き、作者にも、ほかのサーバーにも何も送りません。** 会員登録も、追跡も、利用状況の収集もありません。

- **車から読むもの：** あなたやAIアプリが求めたものです。故障コード、センサーの値、自己診断、電圧、制御ユニットとそのソフトウェアの番号を読みます。VINや車台番号を読むのは、それを求められたときだけです（`read_vin`）。レポートには含めません。
- **パソコンから読むもの：** アダプタを探すときに、シリアルポートの名前を読みます。Bluetooth LEのアダプタを探すときは、近くにあるアダプタらしい機器の名前も読みます。
- **渡す相手：** あなたがつないだAIアプリ（Claudeなど）です。アプリは、あなたのメッセージと同じように、これらをAIのサービスに送り、会話の中に残します。そのサービスの規約と設定が適用されます。AIアプリを使わない場合（`--demo`、`--check`、`--report`）は、あなたのパソコンの中だけです。
- **保存するもの：** あなたが頼まない限り、ログも含めて何も保存しません。レポート用のフォルダを選ぶか、`--report --save` を使うと、実車のレポートをそこに保存します。`--record` を付けると、アダプタと車が返した内容（故障コード、センサーの値、制御ユニットの名前とソフトウェアの番号）をファイルに書き残します。VINや車台番号、ポート名、アドレスは含みません。どのファイルも自分で読むことができ、あなたが消すまで残ります。
- **つなぐ相手：** あなたのアダプタだけです（USB・Bluetooth・WiFi）。探すときは、アダプタらしい機器に名前を問い合わせます。WiFiの場合は、パソコンがつながっているネットワークの中の、よく使われる2つのアドレス（`192.168.0.10` と `192.168.0.74`）です。
- **プログラムの入手元：** インストールや更新のときに、GitHubからダウンロードします。`npm` や `npx` では、そのときnpmからもパッケージを取得します。`npx` は、起動のたびにGitHubに問い合わせます。
- **自分で公開するとき：** 会話や画面、レポートを公開する前に、VINや車台番号、ナンバー、名前を消してください。

質問は[Issue](https://github.com/shoka-jp/obd2-mcp/issues)へどうぞ。人や車を特定できる情報が、あるはずのない所に出ていたら、[非公開でお知らせください](https://github.com/shoka-jp/obd2-mcp/security/advisories/new)。
