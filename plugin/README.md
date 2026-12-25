# obd2-mcp: Claude reads your own car

[English](#english) | [日本語](#日本語)

## English

This plugin adds [obd2-mcp](https://github.com/shoka-jp/obd2-mcp) to Claude Code. Through a cheap ELM327 adapter in the car's diagnostic socket, Claude reads trouble codes, the values from the moment of a fault, live sensors and the state of the car's self-tests. You ask in plain words, for example *"why is my check-engine light on?"*

### Install

```
/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp
```

You need Claude Code 2.1.275 or later and [Node.js](https://nodejs.org/) 22 or 24. With an older Claude Code, run `/plugin marketplace add shoka-jp/obd2-mcp` and then `/plugin install obd2-mcp@obd2-mcp`.

### First steps

1. **Without a car:** ask *"Read the simulated car's trouble codes and tell me what to check before I spend money."* It starts with a simulated car (stored code P0420).
2. **With your car:** park, plug the adapter in, turn the ignition on and ask *"Connect to my car's adapter."* Check [which adapters and cars can work](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/adapters.md) before you buy one.

### Good to know

- **It only reads.** Clearing codes on a real car is not possible with this plugin.
- **Not yet confirmed on a real car.** The project tests with simulated cars and adapters. Please [tell us how it went](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml).
- **Results are observations, not a diagnosis.** Read only while the car is parked.
- **Privacy:** obd2-mcp sends nothing to its author or to any other server. Claude gets the readings that you ask for. [Details](https://github.com/shoka-jp/obd2-mcp/blob/main/PRIVACY.md)

Help: [troubleshooting](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/troubleshooting.md), [issues](https://github.com/shoka-jp/obd2-mcp/issues).

## 日本語

[obd2-mcp](https://github.com/shoka-jp/obd2-mcp)をClaude Codeに加えるプラグインです。車の診断コネクタに挿した安価なELM327アダプタを通して、故障コード、故障したときの値、センサーの値、車の自己診断の状態をClaudeが読みます。「エンジン警告灯が点いたのはなぜ？」のように、普段の言葉で聞けます。

### インストール

```
/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp
```

Claude Code 2.1.275以降と、[Node.js](https://nodejs.org/) 22または24が必要です。Claude Codeが古い場合は、`/plugin marketplace add shoka-jp/obd2-mcp` のあとに `/plugin install obd2-mcp@obd2-mcp` を実行します。

### 最初の使い方

1. **車なしで試す：** 「模擬車両の故障コードを読んで、お金をかける前に確認すべきことを教えて」と聞きます。最初は模擬車両（故障コードP0420）で動きます。
2. **自分の車で使う：** 停車してアダプタを挿し、イグニッションをONにして「車のアダプタにつないで」と頼みます。アダプタを買う前に、[使えるアダプタと車](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/adapters.md#日本語)を確認してください。

### 知っておいてほしいこと

- **読むだけです。** このプラグインでは、実車のコードは消せません。
- **実車ではまだ確認できていません。** 模擬の車とアダプタで試験しています。使ってみた[結果をお知らせください](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)。
- **結果は観測値で、診断ではありません。** 停車中にだけ読んでください。
- **プライバシー：** obd2-mcpは、作者にも、ほかのサーバーにも何も送りません。Claudeには、頼んだ読み取りの結果が渡ります。[詳しく](https://github.com/shoka-jp/obd2-mcp/blob/main/PRIVACY.md#日本語)

困ったとき：[トラブルシューティング](https://github.com/shoka-jp/obd2-mcp/blob/main/docs/troubleshooting.md#日本語)、[Issue](https://github.com/shoka-jp/obd2-mcp/issues)
