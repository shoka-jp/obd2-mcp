# Checking a used car with obd2-mcp / 中古車の現車確認に使う

[English](#english) | [日本語](#日本語) | [Español (guía rápida)](./used-car-check.es.md)

This project has not yet verified a real vehicle or adapter combination. The example output below comes from the simulated vehicle. Results are observations, not a diagnosis, and a scan without trouble codes does not mean the car is in good condition.

## English

### When this helps

- **Before buying a used car.** Trouble codes can be cleared with a scan tool, or by disconnecting the battery, shortly before a viewing. The warning light then stays off for a while. Two things survive: **permanent trouble codes** (`read_permanent_dtcs`) stay until the car confirms the repair by itself, and **readiness monitors** stay incomplete until the car has been driven enough.
- **Just after buying it.** The same reading shows what to report to whoever sold the car: in writing and soon, with the date and the mileage. Tell Claude that the car is already yours.
- **After a repair.** If a permanent code is still there after the workshop cleared the codes, the car has not yet confirmed the fix. This does not mean the repair failed; it usually clears by itself after normal driving.

### At home, before the viewing

1. **Adapter:** USB or classic Bluetooth, not WiFi and not one made for the iPhone ([why, and which cars can work](./adapters.md)).
2. **Computer:** a charged laptop with [obd2-mcp installed](../README.md#install), and internet for it at the viewing, for example through your phone's hotspot. Claude does not work offline.
3. **Practise on a car you know,** such as your own: plug in, connect, read. A problem is easier to solve there than in front of the seller.

### Try it first without a car

In the settings of the Claude Desktop extension or the Claude Code plugin, keep **Adapter connection** as `mock` and set **Mock scenario** to `cleared`. In other clients, set `OBD2MCP_MOCK_SCENARIO=cleared`. Then run the **used_car_check** prompt; when Claude offers to connect to a real car, say that you want to practise with the simulated one. Without an AI client, the demo shows the same simulated car (Node.js 22 or 24):

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz -- obd2-mcp --demo --summary --scenario cleared
```

The simulated car looks like this:

| Reading | Simulated value | What it suggests |
|---|---|---|
| Stored and pending codes | none, warning light off | Nothing active right now |
| Permanent codes | `P0420` | A catalyst-efficiency fault was detected and is not yet confirmed fixed |
| Readiness monitors | catalyst, evaporative system and oxygen sensor incomplete; others complete or not supported | Codes were cleared or the battery was disconnected recently, or the car has not been driven enough since a repair |
| Since codes were last cleared | 1 warm-up, 12 km | Codes were cleared very recently, by a scan tool or (on many cars) a battery disconnect |
| Distance with warning light on | 0 km | Resets to 0 when codes are cleared, so it cannot show how long the light was on before |

Useful questions for this result: when were the codes cleared or the battery replaced, and why? Was anything done on the catalytic converter or oxygen sensors, and are there repair records? Can the car be driven longer, or rechecked later, before you decide? A battery replacement explains the incomplete monitors but not the permanent `P0420`.

### At the viewing

1. **Ask the seller for permission** to plug in an OBD-II adapter and read data. Only read; never clear codes on a car you do not own.
2. With the car **parked**, plug the ELM327 adapter into the OBD-II port, usually under the dashboard on the driver's side. Turn the ignition on, or let the engine idle outdoors.
3. **Connect before you read.** Pair a Bluetooth adapter in the computer's settings, then ask Claude: *"Connect to the car's adapter."* Wait until it says that the adapter answers. Claude Desktop starts with the simulated car every time (unless you changed **Adapter connection**): if an answer calls its data simulated, it is not about this car.
4. In Claude Desktop, choose **used_car_check** from the obd2-mcp prompts in the attachment (+) menu. Optionally add what the seller said (for example "no warning lights, battery replaced last week") and your reply language.
5. Claude asks whether the seller has agreed, unless the car is already yours, and then reads the diagnostic report, the permanent codes, and, if supported, the warm-ups and distance since codes were last cleared, the distance driven with the warning light on, the engine run time, and the odometer recorded by the engine computer (newer cars). It gives a short summary first, then questions for the seller. If the odometer was read, compare it with the dashboard: a large difference is a question for the seller, not proof, because modules can be replaced.
6. **For the test drive, unplug the adapter,** so that nothing is in the way of the pedals. Once parked again, plug it in, ask Claude to reconnect and to read again. It collects a second report and compares it with the first (`compare_diagnostic_reports`): a pending code that appears, or monitors that complete, are more evidence. One drive may not complete every monitor.
7. Unplug the adapter, take the questions to the seller, and let a professional pre-purchase inspection check what a scan cannot see.

### Limits

- Some older cars do not answer at all, among them some sold in Japan before about 2008 ([more about these cars](./troubleshooting.md#cars-from-before-about-2008-older-protocols)). That says nothing about their condition.
- Many vehicles built before about 2010 do not answer permanent-code requests. The tool then returns `null`, which means "unknown", not "no codes".
- Monitors marked `not_supported` do not apply to that car. Some cars normally leave one monitor, often EVAP, incomplete.
- Many mechanical problems (worn suspension, rust, transmission wear, accident repairs) never set a trouble code.

## 日本語

### 役立つ場面

- **中古車を買う前。** 故障コードは、診断機やバッテリーの取り外しで現車確認の直前に消せます。そうすると、しばらくは警告灯も点きません。それでも残るものが2つあります。修理が確認されるまで残る**消去しても残る故障コード**（`read_permanent_dtcs`）と、十分に走るまで未完了のままの**レディネスモニター**です。
- **買ったすぐ後。** 同じ読み取りで、売り手（店や個人）に伝えることが分かります。日付と走行距離をつけて、早めに文章で伝えます。もう自分の車だと、Claudeに伝えてください。
- **修理のあと。** 整備工場がコードを消したあとも消去しても残るコードがあれば、車はまだ修理を確認できていません。修理の失敗を意味するわけではなく、普段どおり走るうちに自然に消えるのが一般的です。

### 前日までに家ですること

1. **アダプタ：** USBかクラシックBluetoothのものを用意します。WiFiのものと、iPhone用のBluetoothアダプタは避けます（[理由と、使える車](./adapters.md#日本語)）。
2. **パソコン：** [obd2-mcpをインストール](../README.ja.md#インストール)したノートパソコンを充電し、現地で使うインターネット（スマートフォンのテザリングなど）も用意します。Claudeはオフラインでは動きません。
3. **自分の車など、よく知っている車で練習します。** 挿す、つなぐ、読む、まで通しておきます。うまくいかないことがあっても、売り手の前で気づくより直しやすいです。

### まず車なしで試す

Claude Desktopの拡張機能やClaude Codeのプラグインの設定で **Adapter connection** を `mock` のままにし、**Mock scenario** を `cleared` にします。ほかのクライアントでは `OBD2MCP_MOCK_SCENARIO=cleared` を設定します。そのうえで **used_car_check** を実行し、Claudeが実車への接続を勧めたら、模擬車両で練習したいと伝えます。AIクライアントがなくても、デモで同じ模擬車両を見られます（Node.js 22または24）。

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.11.0/obd2-mcp-0.11.0.tgz -- obd2-mcp --demo --summary --lang ja --scenario cleared
```

模擬車両は次のように見えます。

| 読み取り項目 | 模擬データの値 | 読み取れること |
|---|---|---|
| 記録済み・保留中のコード | なし、警告灯消灯 | 今は何も検出されていない |
| 消去しても残るコード | `P0420` | 触媒の効率低下が検出され、修理がまだ確認されていない |
| レディネスモニター | 触媒・蒸発ガス・O2センサーが未完了、ほかは完了または非対応 | 最近コードを消したかバッテリーを外した、または修理後の走行がまだ足りない |
| 前回のコード消去から | 暖機1回・12 km | ごく最近、診断機で（多くの車ではバッテリーを外しても）コードが消去された |
| 警告灯点灯後の走行距離 | 0 km | コード消去で0に戻るため、消去前に警告灯がどれだけ点いていたかは分からない |

この結果で売り手に聞くとよいこと：いつ、なぜコードを消したか（またはバッテリーを交換したか）。触媒やO2センサーの修理をしたか、その記録はあるか。決める前に、もう少し走ってから再確認できるか。バッテリー交換は未完了のモニターの説明にはなりますが、消去しても残る `P0420` の説明にはなりません。

### 現車確認の当日

1. OBD-IIアダプタを挿してデータを読むことについて、**売り手の了承を得ます**。読むだけにし、自分の車ではないのでコードは絶対に消しません。
2. 車を**停車**させ、ELM327アダプタをOBD-IIポート（多くは運転席側のダッシュボード下）に挿します。イグニッションをONにするか、屋外でアイドリングします。
3. **読む前に、アダプタにつなぎます。** Bluetoothのアダプタはパソコンの設定でペアリングし、Claudeに「車のアダプタにつないで」と頼みます。アダプタが応答したと返ってくるまで待ってください。Claude Desktopは、起動するたびに模擬車両の状態から始まります（**Adapter connection** を変えた場合を除く）。答えに「模擬」とあれば、目の前の車のデータではありません。
4. Claude Desktopの添付（＋）メニューから、obd2-mcpのプロンプト **used_car_check** を選びます。売り手の説明（例：「警告灯なし、先週バッテリー交換」）と返答言語は任意で入力できます。
5. Claudeは、売り手の了承があるか（もう自分の車なら不要です）を確かめてから、整備相談レポート、消去しても残るコード、対応していれば前回のコード消去からの暖機回数と走行距離、警告灯点灯後の走行距離、エンジン稼働時間、エンジンコンピューターが記録した走行距離（新しい車のみ）を読みます。最初に短い要約を示し、そのあとに売り手への質問をまとめます。走行距離が読めた場合はメーターの表示と比べてください。大きな差は売り手に聞くべきことですが、部品の交換でも差は出るため、改ざんの証拠ではありません。
6. **試乗の間はアダプタを抜き**、ペダルの邪魔になるものがないようにします。停車したら挿し直し、Claudeに再接続を頼んで、もう一度読んでもらいます。2回目のレポートを集め、1回目と比べます（`compare_diagnostic_reports`）。保留中のコードが出たり、未完了だったモニターが完了したりすれば、判断材料が増えます。1回の走行ですべてのモニターが完了するとは限りません。
7. アダプタを抜き、まとめた質問を売り手に確認します。スキャンでは分からない部分は、プロの購入前点検で見てもらいます。

### 限界

- 古い車には、まったく応答しないものがあります。おおむね2008年より前の国内向けの車の一部もそうです（[詳しく](./troubleshooting.md#おおむね2008年より前の車古い通信規格)）。応答がないことから、車の状態は分かりません。
- 2010年頃より前の車の多くは、消去しても残るコードの要求に応答しません。その場合は `null`（不明）で、「コードなし」ではありません。
- `not_supported` のモニターはその車には当てはまりません。EVAPなど1つのモニターが普段から未完了の車もあります。
- 足回りの摩耗、さび、変速機の摩耗、事故修理など、故障コードを記録しない不具合は多くあります。
