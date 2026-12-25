# Try vehicle diagnostics without a car / 車なしで試す診断デモ

**English / 日本語** | [Español (guía rápida)](./try-mock.es.md)

This walkthrough uses simulated data, not a real vehicle. AI wording varies; the goal is to inspect tool output and distinguish observations from hypotheses.

## Run the standalone demo

No AI client, car, or adapter is required. With Node.js 22 or 24 and npm, run the release package directly, without Git:

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz -- obd2-mcp --demo --summary
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz -- obd2-mcp --demo --summary --lang ja
```

Or, from a source checkout (Git required):

```bash
git clone https://github.com/shoka-jp/obd2-mcp.git
cd obd2-mcp
npm ci
npm run demo
npm run demo:ja
```

`npm run demo` prints an English summary; `npm run demo:ja` prints a Japanese
summary. Both build the project and use simulated data. See the [captured mock
output](./demo-results.md) for an example. A successful run is not a diagnosis
and does not prove that a real vehicle or adapter is compatible.

## Optional: connect an MCP client

Every option starts with the simulated vehicle. If Claude offers to connect to a real car first, say that you want to practise with the simulated one.

- **Claude Desktop:** download `obd2-mcp-0.11.0.mcpb` from the [v0.11.0 release](https://github.com/shoka-jp/obd2-mcp/releases/tag/v0.11.0) and open it with Claude Desktop. No terminal is needed.
- **Claude Code:** [install the plugin](../README.md#claude-code-install-the-plugin) with one command. It needs Git.
- **Claude Code, without Git:** instead of the plugin, after running the demo above once (so npm has the package cached), register the same package:

  ```bash
  claude mcp add obd2 --env OBD2MCP_CONNECTION=mock -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz obd2-mcp
  ```

  On native Windows, put `cmd /c` before `npx`.
- **Claude Code, from the source checkout:** continue below.

From the same checkout:

```bash
npm run build
node -p "require('node:path').resolve('dist/index.js')"
```

Replace `/absolute/path/to/obd2-mcp/dist/index.js` below with the absolute path
printed by the last command. Windows JSON configuration can use forward
slashes. For Claude Desktop, follow the [README](../README.md#from-source)
instead.

Register an explicitly simulated connection:

```bash
claude mcp add obd2 --env OBD2MCP_CONNECTION=mock -- node "/absolute/path/to/obd2-mcp/dist/index.js"
```

If a server named obd2 is already registered, inspect its configuration before changing it. Confirm the connection is mock before proceeding.

## Three prompts

Or use the server's guided prompt `check_engine_light` (in Claude Code, type `/check_engine_light`), which runs a similar sequence.

1. "Use connection_status and read_dtcs on the mock vehicle. Show the tool results separately from your interpretation."
2. "Read the freeze frame and live data. Which observations could help investigate the stored code, and which information is still missing?"
3. "Summarize the observations, possible explanations, and what would need verification on a real vehicle. Do not clear any codes."

The documented mock scenario is a warm idling sedan with a stored P0420 and the malfunction indicator on. A successful demo means the tools return simulated diagnostic data. It does not establish the cause of a real fault or prove adapter compatibility.

To explore other simulated cases, choose `healthy`, `misfire`, `lean`, `evap`, `cleared`, `partial` or `diesel` as **Mock scenario** in the settings of the Claude Desktop extension or the Claude Code plugin, or as `OBD2MCP_MOCK_SCENARIO` in other clients ([setup and limitations](../README.md#try-another-mock-scenario)).

### A question to try in each scenario

Each scenario is built to show one situation. These questions are starting points; AI wording varies, and the data is synthetic.

| Scenario | Try asking | What the simulated data contains |
| --- | --- | --- |
| `healthy` | "Is the simulated car ready for an emissions inspection?" | No codes, the warning light off and every readiness monitor complete |
| `misfire` | "Which cylinder of the simulated car is misfiring, and what do you base that on?" | P0301 and misfire counts for cylinder 1 in the self-test results (`read_monitor_tests`). This simulated car has two cylinder banks: `read_readiness` lists `B2S1` and `B2S2` under `oxygen_sensors`, and the bank 2 oxygen sensors can be read by name as `o2_b2s1_voltage` (upstream, switching) and `o2_b2s2_voltage` (downstream, steady). Because of the misfire code, the diagnostic report with the default sensors also reads the bank 2 fuel trims `stft_b2` and `ltft_b2` and lists them under `added_for_codes`; fuel trims do not show which cylinder misfires |
| `lean` | "Do the fuel trims of the simulated car agree with the stored code?" | P0171 with bank 1 short- and long-term fuel trims well above zero, live and in the freeze frame. This simulated car has a wide-range upstream oxygen sensor: `o2_b1s1_lambda` reads close to 1 while the trims are high, and `o2_b1s1_voltage` is unavailable. Because of the lean code, the diagnostic report with the default sensors also reads the bank 2 fuel trims `stft_b2` and `ltft_b2` and the measured lambda `o2_b1s1_lambda`, and lists them under `added_for_codes`; here the bank 2 trims read near zero while bank 1 is high, and the comparison does not identify the cause. A lambda near 1 does not rule out a problem: the high trims are what is holding it there |
| `evap` | "Which self-test of the simulated car failed, and what is inexpensive to check first?" | P0456 and a failed very-small-leak test in the self-test results; `evap_vapor_pressure` reads a slight vacuum (−180 Pa), which alone does not confirm or rule out a leak. Because of the EVAP code, the diagnostic report (`read_diagnostic_report` with the default sensors) also reads `evap_purge` and `evap_vapor_pressure` and lists them under `added_for_codes` |
| `cleared` | "Suppose I want to buy the simulated car. Were its codes cleared recently?" | Nothing stored and the light off, but a permanent P0420, three incomplete monitors and little driving since the codes were cleared |
| `partial` | "What could you not read from the simulated car, and what does that leave unknown?" | P0128 with coolant at 72 °C, several unsupported sensors, no freeze frame and no self-test results. Because of the thermostat code, a diagnostic report with the default sensors also reads `run_time` and asks for `ambient_temp`, which this car does not answer (`added_for_codes` lists it under `not_answered`) |
| `diesel` | "Which readiness monitors does the simulated diesel have, and which one is incomplete?" | P2463, diesel readiness monitors and the particulate filter monitor incomplete |

The answers describe simulated data. They do not show what a real car with the same code needs.

### Compare two reports

The mock is also a safe place to see how a before-and-after comparison reads. Ask in turn:

1. "Collect a diagnostic report of the simulated car."
2. "Clear the codes on the mock vehicle." Claude asks you to confirm before it clears.
3. "Collect another report and compare it with the previous one."

With the default scenario, `compare_diagnostic_reports` shows P0420 gone, the warning light off and readiness monitors back to incomplete. That is what a recent code clear looks like, not a repair. Clearing here changes only the simulated car. On a real car, code clearing stays off unless you enable it, and clearing erases freeze frame data and resets the readiness monitors. To compare reports from a real car across days, see "See what changed" under [One-call evidence report](../README.md#one-call-evidence-report).

### Practise a note for a workshop

The mock is also a place to see what a handover note looks like before you need one. Use the guided prompt `workshop_handover` (in Claude Code, type `/workshop_handover`; you can add symptoms and a reply language), or ask in your own words:

"Prepare a handover note for a workshop from the mock vehicle. Put a short covering note in front, then show the formatted report unchanged. Keep the freeze frame separate from live readings, and do not add a diagnosis."

The prompt asks Claude to collect a diagnostic report (`read_diagnostic_report`), put a short covering note with questions for the workshop in front, and show the readable version (`format_diagnostic_report`, English or Japanese). It does not ask for the VIN or chassis number and does not clear codes. The wording of the covering note varies, and here everything describes the simulated car. With a real car, read the note before you share it: adapter error text can contain device details.

## If it does not work

Check Node.js availability and that the client can start the MCP server. For a real adapter, see [connection troubleshooting](./troubleshooting.md). Include the package version, client, OS, exact reproduction steps, and sanitized error output in a [bug report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=bug_report.md). Never post VINs, chassis numbers or credentials.

## 日本語

### AIクライアントなしで試す

AIクライアント・車・アダプタは不要です。Node.js 22または24とnpmがあれば、Gitを使わずにリリースパッケージを直接実行できます。

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz -- obd2-mcp --demo --summary --lang ja
```

ソースから実行する場合（Gitが必要）：

```bash
git clone https://github.com/shoka-jp/obd2-mcp.git
cd obd2-mcp
npm ci
npm run demo
npm run demo:ja
```

`npm run demo` は英語、`npm run demo:ja` は日本語の要約を表示します。どちらもビルド後に模擬データを使用します。[模擬出力の例](./demo-results.md)も参照できます。実行できても実車の故障診断や、車両・アダプタとの互換性を証明するものではありません。

### 次の選択肢：MCPクライアントにつなぐ

どの方法も最初は模擬車両で動きます。Claudeが実車への接続を勧めたら、模擬車両で練習したいと伝えてください。

- **Claude Desktop：** [v0.11.0リリース](https://github.com/shoka-jp/obd2-mcp/releases/tag/v0.11.0)から `obd2-mcp-0.11.0.mcpb` をダウンロードし、Claude Desktopで開きます。ターミナルは不要です。
- **Claude Code：** 1つのコマンドで[プラグインを入れます](../README.ja.md#claude-codeプラグインを入れる)。Gitが必要です。
- **Claude Code（Gitを使わない場合）：** プラグインの代わりに、上のデモを一度実行してパッケージをキャッシュしてから、同じパッケージを登録します。

  ```bash
  claude mcp add obd2 --env OBD2MCP_CONNECTION=mock -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz obd2-mcp
  ```

  Windows（WSLではない環境）では `npx` の前に `cmd /c` を付けます。
- **Claude Code（ソースから）：** 以下に進みます。

ソースから使う場合は、Claude Codeを用意し、同じフォルダーで次を実行します。最後に表示されるパスは、使用するパソコンやフォルダーによって異なります。

```bash
npm run build
node -p "require('node:path').resolve('dist/index.js')"
```

次の `/absolute/path/to/obd2-mcp/dist/index.js` を、最後に表示された絶対パスに置き換えて実行します。これは車両に接続しないモックの登録です。

```bash
claude mcp add obd2 --env OBD2MCP_CONNECTION=mock -- node "/absolute/path/to/obd2-mcp/dist/index.js"
```

同名の登録がある場合は既存設定を確認し、モック接続であることを確認してから進んでください。Claude Desktopを使う場合は[設定例](../README.ja.md#ソースからビルドする方法)を参照してください。

次の順番で質問します。サーバーのガイド付きプロンプト `check_engine_light`（Claude Codeでは `/check_engine_light` と入力）でも、同様の流れで確認できます。

1. 「模擬車両に対してconnection_statusとread_dtcsを実行し、ツールの出力と解釈を分けて表示して」
2. 「フリーズフレームとライブデータを読み、原因を調べる材料と、まだ不足している情報を整理して」
3. 「観測した事実・原因の仮説・実車なら確認が必要な点をまとめて。コードは消去しないで」

モックは暖機済みのセダンで、P0420が記録され警告灯が点いた想定です。模擬データの取得を体験するもので、実車の故障原因やアダプタの適合を証明するものではありません。

別の模擬例を試すには、`healthy`、`misfire`、`lean`、`evap`、`cleared`、`partial`、`diesel` のいずれかを、Claude Desktopの拡張機能やClaude Codeのプラグインの設定では **Mock scenario** に、ほかのクライアントでは `OBD2MCP_MOCK_SCENARIO` に指定します（[設定方法と注意点](../README.ja.md#別のモックシナリオを試す)）。

#### シナリオごとの質問例

各シナリオは 1 つの状況を見せるために作られています。質問は出発点で、AIの言い回しは毎回変わります。データはすべて模擬です。

| シナリオ | 聞いてみる質問 | 模擬データの内容 |
| --- | --- | --- |
| `healthy` | 「模擬車両は排ガス検査を受けられる状態？」 | コードなし・警告灯消灯・レディネスモニターはすべて完了 |
| `misfire` | 「模擬車両はどの気筒が失火している？ 根拠も教えて」 | P0301と、自己診断結果（`read_monitor_tests`）の1番気筒の失火回数。この模擬車両はバンクが2つあるエンジンで、`read_readiness` の `oxygen_sensors` に `B2S1` と `B2S2` が含まれ、バンク2のO2センサーを `o2_b2s1_voltage`（上流、上下に振れる）と `o2_b2s2_voltage`（下流、ほぼ一定）という名前で読めます。失火のコードがあるため、既定のセンサーでの診断レポートはバンク2の燃料補正 `stft_b2` と `ltft_b2` も読み取り、`added_for_codes` に記録します（燃料補正の値から、失火している気筒は分かりません） |
| `lean` | 「模擬車両の燃料補正の値は、記録されたコードと合っている？」 | P0171と、ライブデータ・フリーズフレームの両方で大きくプラスのバンク1燃料補正（短期・長期）。この模擬車両は上流に広域O2センサーを持ち、燃料補正が大きい一方で `o2_b1s1_lambda` は1付近を示し、`o2_b1s1_voltage` は読めません。混合気が薄いことを示すコードがあるため、既定のセンサーでの診断レポートはバンク2の燃料補正 `stft_b2`・`ltft_b2` と実測空燃比 `o2_b1s1_lambda` も読み、`added_for_codes` に記録します。この模擬車両ではバンク1が大きくプラスなのに対し、バンク2は0付近です（比べても原因は特定できません）。λが1に近くても問題がないとは言えません。大きな燃料補正がλを1付近に保っているためです |
| `evap` | 「模擬車両はどの自己診断が不合格？ お金をかけずに先に確認できることは？」 | P0456と、自己診断結果の微小リークテスト不合格。`evap_vapor_pressure` はわずかな負圧（−180 Pa）で、この値だけではリークの有無は分かりません。EVAP系のコードがあるため、診断レポート（既定のセンサーでの `read_diagnostic_report`）は `evap_purge` と `evap_vapor_pressure` も読み、`added_for_codes` に記録します |
| `cleared` | 「模擬車両を中古で買うつもりで見ています。最近コードが消去されていない？」 | 記録済みコードなし・警告灯消灯だが、消去しても残るP0420、未完了のモニター3つ、消去後の走行がわずか |
| `partial` | 「模擬車両で読めなかった項目は？ そのせいで分からないことは？」 | P0128・水温72℃・一部センサー非対応・フリーズフレームなし・自己診断結果なし。サーモスタットのコードがあるため、既定のセンサーでの診断レポートは `run_time` も読み取り、`ambient_temp` も問い合わせますが、この車は応答しません（`added_for_codes` の `not_answered` に入ります） |
| `diesel` | 「模擬のディーゼル車にはどのレディネスモニターがある？ 未完了はどれ？」 | P2463、ディーゼル用のレディネスモニター、粒子状物質フィルターのモニターが未完了 |

回答は模擬データの説明です。同じコードが出た実車に何が必要かを示すものではありません。

#### 2つのレポートを比べる

模擬車両は、前後の比較がどう見えるかを安全に確かめる場所にもなります。次の順番で頼みます。

1. 「模擬車両の診断レポートを集めて」
2. 「模擬車両のコードを消去して」（消去の前に、Claudeが確認を求めます）
3. 「もう一度レポートを集めて、前のレポートと比べて」

既定のシナリオでは、`compare_diagnostic_reports` が、P0420が消えたこと、警告灯が消えたこと、レディネスモニターが未完了に戻ったことを示します。これは修理した結果ではなく、コードを消去した直後の見え方です。ここでの消去が変えるのは模擬車両だけです。実車では、コード消去は有効にしない限り使えず、消去するとフリーズフレームが失われ、レディネスモニターがリセットされます。実車のレポートを日をまたいで比べる方法は、READMEの[整備相談レポート](../README.ja.md#整備相談レポート)にある「何が変わったかを見る」を参照してください。

#### 整備工場向けのメモを練習する

模擬車両は、整備工場に渡すメモがどう見えるかを、必要になる前に確かめる場所にもなります。ガイド付きプロンプト `workshop_handover`（Claude Codeでは `/workshop_handover` と入力。症状と返答の言語を添えられます）を使うか、自分の言葉で頼みます。

「模擬車両のデータから、整備工場に渡すメモを作って。最初に短い添え書きを付けて、そのあとに整形済みのレポートをそのまま見せて。フリーズフレームとライブデータは分けて、診断は書かないで」

このプロンプトは、診断レポートを集め（`read_diagnostic_report`）、整備工場への質問を含む短い添え書きのあとに、読みやすい形のレポート（`format_diagnostic_report`、英語または日本語）を示すようClaudeに頼みます。車台番号は求めず、コードも消去しません。添え書きの言い回しは毎回変わり、ここでの内容はすべて模擬車両のものです。実車で使うときは、渡す前に内容を確認してください。アダプタのエラー文に機器の情報が含まれることがあります。

## Next steps / 次にできること

- Explore [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) for structured investigation workflows.
- [Follow shoka](https://github.com/shoka-jp) or [support the projects](https://github.com/sponsors/shoka-jp).
- Share what worked and where you got stuck through an issue. 試せた環境や詰まった手順をIssueで教えてください。
- Tried a real adapter? Use the [real setup report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml). 実機で試した結果は[動作報告](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml)から送れます。
