# Before the 車検: what you can check yourself / 車検の前に自分で確かめる

[English](#english) | [日本語](#日本語)

This project has not yet verified a real vehicle or adapter combination. Results are observations, not a diagnosis, and nothing here is a promise that the car will pass.

このプロジェクトでは、実車とアダプタの組み合わせをまだ検証していません。読み取った結果は診断ではなく、異常が出なくても車検に通る保証にはなりません。

## English

This page is about the inspection in Japan (車検). For an inspection elsewhere, use the `inspection_check` prompt and name the place.

### What the inspection looks at, and what obd2-mcp can read

| In the inspection | obd2-mcp |
|---|---|
| Engine warning light: must not stay on | Reads it: `read_dtcs` |
| Other warning lights, such as ABS and airbag: must not stay on | No. Look at the dashboard with the engine running, outdoors |

Some newer cars also get the **OBD inspection (OBD検査)**, in which an official app reads the car. Besides the engine warning light, it judges:

| The official app judges | obd2-mcp |
|---|---|
| Battery voltage | Reads it, roughly: `read_battery_voltage` |
| Readiness monitors: has the car finished its self-tests? | Reads them: `read_readiness` |
| Certain trouble codes (特定DTC) | Reads the emission codes: `read_dtcs`. It does not know which of them count |
| Safety systems, such as driver assistance and brakes | No |

A 特定DTC fails the car even when no light is on. Such a car also fails when not a single self-test is complete ([MLIT, June 2026](https://www.mlit.go.jp/jidosha/content/002008190.pdf), in Japanese). That can happen right after a battery change or cleared codes. This project does not know whether one complete self-test is enough, or which voltage.

### Does your car get the OBD inspection?

Look at the remarks (備考) on the registration certificate (車検証). The year of your car does not tell: what counts is when the model came out, October 2021 or later, for imported ones October 2022 or later.

- **"OBD検査対象" is not there:** no OBD inspection. A warning light that stays on still fails the car.
- **"OBD検査対象" is there:** the car gets it. Some of these cars, such as very new ones, do not need it yet; the workshop can tell.

If you cannot find the remarks, for example on an electronic certificate, ask the workshop. The official app is for workshops and inspectors, so you cannot run this check yourself.

### Three or four weeks before

1. [Connect to the car](../README.md#connecting-a-real-car) and choose the prompt `inspection_check`, in the attachment (+) menu of Claude Desktop. In the field about the car, write "車検", the model year and, if it is on the certificate, "OBD検査対象". Unplug the adapter afterwards: it can drain the battery.
2. **A warning light is on, or there is a code:** see a workshop now, not on the day of the inspection. If the engine light flashes, do not drive there; call. Do not have the codes cleared just to pass: the fault stays, and the self-tests start again from zero.
3. **No light is on, but self-tests are open,** for example after a new battery: drive as usual for some days and read again. As far as this project knows, open self-tests matter only for a car with "OBD検査対象".
4. **"OBD検査対象" stands on the certificate:** ask the workshop that does your 車検 or service, "I would like to have the car serviced early, before the 車検. Can you run the OBD確認 then, too?" The official app has this mode for checks before the real one, and it covers the safety systems, too. As far as this project knows, a workshop may use the app only for cars that it has serviced, so it may refuse the check alone.

**The car does not answer?** Many electric cars and some of the newest cars [do not](./troubleshooting.md#the-adapter-answers-but-the-vehicle-does-not). Then go by the warning lights and the certificate, and ask the workshop.

Lights, tyres, brakes and papers matter just as much: see the [checklist for the 車検](https://shoka-jp.github.io/automotive-ai-skills/docs/ja/shaken-checklist.html) of our sister project (in Japanese).

### Where this comes from

From excerpts that a web search showed on 2026-12-25, and on 2026-12-30 for the count of the ministry; the pages themselves have not been read. If something is wrong or has changed, please [open an issue](https://github.com/shoka-jp/obd2-mcp/issues).

- What the official app judges: [its manual, chapter 6](https://www.obd.naltec.go.jp/wp-content/uploads/%E3%80%90%E7%89%B9%E5%AE%9ADTC%E7%85%A7%E4%BC%9A%E3%82%A2%E3%83%97%E3%83%AA%E3%80%90Android%E3%80%91%E6%93%8D%E4%BD%9C%E3%83%9E%E3%83%8B%E3%83%A5%E3%82%A2%E3%83%AB%E3%80%916%E7%AB%A0_OBD%E6%A4%9C%E6%9F%BB%E7%B5%90%E6%9E%9C%E3%82%92%E7%A2%BA%E8%AA%8D%E3%81%99%E3%82%8B.pdf)
- Whom it is for: [its page in the app store](https://play.google.com/store/apps/details?id=jp.go.naltec.android.obd&hl=ja)
- The remark on the certificate, cars that do not need the inspection yet, and codes without a light: [a guide for workshops](https://l11.j-carnet.co.jp/index.php/obd-taishosha/)
- The mode for checks before the inspection: [an explanation for workshops](https://next.broadleaf.co.jp/obd-inspection/)
- Only for cars that the workshop has serviced: [the rules for using the app](https://www.obd.naltec.go.jp/wp-content/uploads/%E7%89%B9%E5%AE%9ADTC%E7%85%A7%E4%BC%9A%E3%82%A2%E3%83%97%E3%83%AA%E5%88%A9%E7%94%A8%E8%A6%81%E9%A0%98.pdf)

## 日本語

日本の車検についてのページです。ほかの国の検査では、プロンプト `inspection_check` に場所を書いて使ってください。

### 車検で見られることと、obd2-mcpで読めるもの

| 車検で見られること | obd2-mcp |
|---|---|
| エンジン警告灯：点いたままだと不合格 | 読めます：`read_dtcs` |
| ABSやエアバッグなど、ほかの警告灯：点いたままだと不合格 | 読めません。屋外でエンジンをかけて、メーターを見てください |

新しめの車の一部は、**OBD検査** も受けます。公式のアプリで車を読み取る検査で、エンジン警告灯のほかに、次のことが判定されます。

| 公式のアプリが判定すること | obd2-mcp |
|---|---|
| バッテリーの電圧 | おおよその値を読めます：`read_battery_voltage` |
| レディネスモニター（車の自己診断が終わっているか） | 読めます：`read_readiness` |
| 特定DTCと呼ばれる故障コードがないか | 排出ガス関係のコードは読めます：`read_dtcs`。どれが特定DTCかは分かりません |
| 運転支援やブレーキなどの安全装置 | 読めません |

特定DTCがあると、警告灯が点いていなくても不合格です。この検査では、自己診断が1つも終わっていない車も不合格です（[国土交通省の集計、2026年6月](https://www.mlit.go.jp/jidosha/content/002008190.pdf)）。バッテリーの交換やコードの消去のすぐ後に、起きることがあります。1つ終わっていれば足りるのか、電圧が何ボルトあればよいかは、このプロジェクトでは分かっていません。

### 自分の車はOBD検査の対象か

車検証の備考欄を見てください。年式だけでは分かりません。その車がいつ造られたかではなく、その型がいつ出たか（2021年10月以降、輸入車は2022年10月以降）で決まるからです。

- **「OBD検査対象」と書かれていない：** OBD検査は受けません。警告灯が点いたままだと不合格になるのは、ほかの車と同じです。
- **「OBD検査対象」と書かれている：** OBD検査を受けます。ただし、出たばかりの型や登録したばかりの車など、まだ受けなくてよい車もあります。整備工場に聞けば分かります。

備考欄が見当たらないとき（電子車検証など）も、整備工場に聞いてください。公式のアプリは整備工場や検査員のためのもので、持ち主が自分で判定することはできません。

### 3〜4週間前にすること

1. [車につなぎ](../README.ja.md#実車への接続)、Claude Desktopの添付（＋）メニューから、プロンプト `inspection_check` を選びます。車についての欄には、「車検」と年式、車検証にあれば「OBD検査対象」も書いてください。終わったらアダプタを抜きます。挿したままだと、バッテリーが上がることがあります。
2. **警告灯が点いている、またはコードがある：** 車検の当日ではなく、今、整備工場に相談してください。エンジン警告灯が点滅しているときは、走らずに電話で相談します。通すためだけにコードを消してもらうのは避けます。故障は残り、自己診断も最初からやり直しになります。
3. **警告灯は点いていないが、終わっていない自己診断がある**（バッテリー交換のあとなど）：数日、普段どおりに走ってから、もう一度読みます。このプロジェクトで分かっているかぎり、これが関係するのは「OBD検査対象」の車だけです。
4. **車検証に「OBD検査対象」とある：** 車検や点検を頼む整備工場に、「車検の前に、早めに点検をお願いしたいのですが、OBD確認もしてもらえますか？」と聞いてください。OBD確認は、本番の前に確かめるための公式のアプリのモードで、安全装置も見てもらえます。工場がこのアプリを使えるのは、自分のところで点検整備をした車だけのようなので、確認だけを頼むと断られるかもしれません。

**車が応答しないとき：** 多くの電気自動車と一部の最新の車は、[応答しません](./troubleshooting.md#アダプタは応答するが車両が応答しない)。そのときは警告灯と車検証を見て、あとは整備工場に聞いてください。

灯火類・タイヤ・ブレーキ・書類も同じように大切です。姉妹プロジェクトの[車検前セルフチェックリスト](https://shoka-jp.github.io/automotive-ai-skills/docs/ja/shaken-checklist.html)をご覧ください。

### 出典

2026年12月25日（国土交通省の集計は30日）に、ウェブ検索の結果に出た抜粋で確かめました。ページそのものは、まだ読んでいません。違っているところや変わったところがあれば、[お知らせください](https://github.com/shoka-jp/obd2-mcp/issues)。

- 公式のアプリが判定すること：[操作マニュアルの6章](https://www.obd.naltec.go.jp/wp-content/uploads/%E3%80%90%E7%89%B9%E5%AE%9ADTC%E7%85%A7%E4%BC%9A%E3%82%A2%E3%83%97%E3%83%AA%E3%80%90Android%E3%80%91%E6%93%8D%E4%BD%9C%E3%83%9E%E3%83%8B%E3%83%A5%E3%82%A2%E3%83%AB%E3%80%916%E7%AB%A0_OBD%E6%A4%9C%E6%9F%BB%E7%B5%90%E6%9E%9C%E3%82%92%E7%A2%BA%E8%AA%8D%E3%81%99%E3%82%8B.pdf)
- アプリの対象者：[アプリの配布ページ](https://play.google.com/store/apps/details?id=jp.go.naltec.android.obd&hl=ja)
- 車検証の備考欄、まだ受けなくてよい車、警告灯が点いていないときのコード：[整備工場向けの解説](https://l11.j-carnet.co.jp/index.php/obd-taishosha/)
- 車検の前に確かめるモード：[整備工場向けの説明](https://next.broadleaf.co.jp/obd-inspection/)
- 点検整備をした車だけに使えること：[アプリの利用についての決まり](https://www.obd.naltec.go.jp/wp-content/uploads/%E7%89%B9%E5%AE%9ADTC%E7%85%A7%E4%BC%9A%E3%82%A2%E3%83%97%E3%83%AA%E5%88%A9%E7%94%A8%E8%A6%81%E9%A0%98.pdf)
