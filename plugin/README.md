# obd2-mcp: Claude reads your own car

[English](#english) | [日本語](#日本語)

## English

This plugin adds [obd2-mcp](https://github.com/shoka-jp/obd2-mcp) to Claude Code. Through a cheap ELM327 adapter in the car's diagnostic socket, Claude reads trouble codes, the values from the moment of a fault, live sensors and the state of the car's self-tests. You ask in plain words, for example *"why is my check-engine light on?"*

### Install

```
/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp
```

You need Claude Code, [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) 22 or 24. The first start downloads the program from GitHub, so do it at home. Before version 2.1.275 of Claude Code, run `/plugin marketplace add shoka-jp/obd2-mcp` and then `/plugin install obd2-mcp@obd2-mcp` instead.

### First steps

1. **Without a car:** ask *"Read the simulated car's trouble codes and tell me what to check before I spend money."* It starts with a simulated car (stored code P0420).
2. **With your car:** park, plug the adapter in, turn the ignition on and ask *"Connect to my car's adapter."* ([step by step](https://github.com/shoka-jp/obd2-mcp/blob/main/README.md#connecting-a-real-car)). Check [which adapters and cars can work](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/adapters.md) before you buy one.
3. **To keep the adapter** after a restart: open `/plugin`, choose **OBD-II Car Diagnostics (ELM327)** under **Installed**, then **Configure**, and set **Adapter connection** to the value that Claude shows, for example `serial:COM3`.

### Good to know

- **It only reads.** Clearing codes on a real car is switched off, and the settings of this plugin have no switch for it.
- **Not yet confirmed on a real car.** The project tests with simulated cars and adapters. Please [tell us how it went](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml).
- **Results are observations, not a diagnosis.** Read only while the car is parked.
- **No tools?** `/plugin` shows the reason under **Errors**, for example that the download failed. Then start Claude Code again where you have internet.
- **Help:** [troubleshooting](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/troubleshooting.md), [issues](https://github.com/shoka-jp/obd2-mcp/issues).

### Privacy policy

obd2-mcp runs on your computer and sends nothing to its author or to any other server. Claude Code gets the readings and sends them to its AI service, like your own messages. Reports are saved only if you choose a folder for them. [What it reads, who gets it and what it stores](https://github.com/shoka-jp/obd2-mcp/blob/main/PRIVACY.md).

## 日本語

[obd2-mcp](https://github.com/shoka-jp/obd2-mcp)をClaude Codeに加えるプラグインです。車の診断コネクタに挿した安価なELM327アダプタを通して、故障コード、故障したときの値、センサーの値、車の自己診断の状態をClaudeが読みます。「エンジン警告灯が点いたのはなぜ？」のように、普段の言葉で聞けます。

### インストール

```
/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp
```

Claude Code、[Git](https://git-scm.com/)、[Node.js](https://nodejs.org/) 22または24が必要です。最初の起動でプログラムをGitHubからダウンロードするので、家で済ませてください。Claude Codeが2.1.275より古い場合は、代わりに `/plugin marketplace add shoka-jp/obd2-mcp` のあとに `/plugin install obd2-mcp@obd2-mcp` を実行します。

### 最初の使い方

1. **車なしで試す：** 「模擬車両の故障コードを読んで、お金をかける前に確認すべきことを教えて」と聞きます。最初は模擬車両（故障コードP0420）で動きます。
2. **自分の車で使う：** 停車してアダプタを挿し、イグニッションをONにして「車のアダプタにつないで」と頼みます（[手順](https://github.com/shoka-jp/obd2-mcp/blob/main/README.ja.md#実車への接続)）。アダプタを買う前に、[使えるアダプタと車](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/adapters.md#日本語)を確認してください。
3. **再起動後も同じアダプタを使う：** `/plugin` を開き、**Installed** で **OBD-II Car Diagnostics (ELM327)** を選んで **Configure** に進み、**Adapter connection** にClaudeが示した値（例：`serial:COM3`）を設定します。

### 知っておいてほしいこと

- **読むだけです。** 実車のコードの消去は無効にしてあり、このプラグインの設定には、有効にする項目がありません。
- **実車ではまだ確認できていません。** 模擬の車とアダプタで試験しています。使ってみた[結果をお知らせください](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)。
- **結果は観測値で、診断ではありません。** 停車中にだけ読んでください。
- **ツールが出ないとき：** `/plugin` の **Errors** に、ダウンロードに失敗したなどの理由が表示されます。ネットにつながる所で、Claude Codeを起動し直してください。
- **困ったとき：** [トラブルシューティング](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/troubleshooting.md#日本語)、[Issue](https://github.com/shoka-jp/obd2-mcp/issues)

### プライバシーポリシー

obd2-mcpはあなたのパソコンの中で動き、作者にも、ほかのサーバーにも何も送りません。Claude Codeは、読み取った内容を受け取り、あなたのメッセージと同じようにAIのサービスへ送ります。レポートが保存されるのは、保存先のフォルダを選んだときだけです。[何を読み、誰に渡り、何を保存するか](https://github.com/shoka-jp/obd2-mcp/blob/main/PRIVACY.md#日本語)。
