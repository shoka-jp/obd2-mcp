# Before the 車検: what you can check yourself / 車検の前に自分で確かめる

[English](#english) | [日本語](#日本語)

This project has not yet verified a real vehicle or adapter combination. Results are observations, not a diagnosis, and nothing here is a promise that the car will pass.

## English

This page is about the inspection in Japan (車検). For an inspection elsewhere, use the same prompt and name the place.

### What the inspection looks at, and what obd2-mcp can read

| In the inspection | obd2-mcp |
|---|---|
| Engine warning light: must not stay on | Reads it: `read_dtcs` |
| Other warning lights, such as ABS and airbag: must not stay on | No. Look at the dashboard with the engine running |

Some newer cars also get the **OBD inspection (OBD検査)**, in which an official app reads the car:

| The official app judges | obd2-mcp |
|---|---|
| Battery voltage | Reads it, roughly: `read_battery_voltage` |
| Readiness monitors: has the car finished its self-tests? | Reads them: `read_readiness` |
| Trouble codes that the maker has named for this (特定DTC) | Reads the emission codes: `read_dtcs`. It does not know which of them count |
| Safety systems, such as driver assistance and brakes | No |

### Does your car get the OBD inspection?

Look at the remarks (備考) on the registration certificate (車検証). Only a car with "OBD検査対象" there can get it: models that came out in October 2021 or later, imported ones in October 2022 or later. The official app is for workshops and inspectors, so you cannot run this check yourself.

### Three or four weeks before

1. [Connect to the car](../README.md#connecting-a-real-car) and choose the `inspection_check` prompt. Write "車検" and the model year in the field about the car.
2. **The warning light is on, or there is a code:** see a workshop now, not on the day of the inspection. Do not have the codes cleared just to pass. The fault stays, and the self-tests start again from zero.
3. **Self-tests are open,** for example after a new battery: drive as usual for some days and read again.
4. **"OBD検査対象" stands on the certificate:** ask the workshop, "Can you run the OBD確認 before the inspection?" The official app has this mode for checks before the real one, and it also reads the safety systems.

Lights, tyres, brakes and papers matter just as much: see the [checklist for the 車検](https://shoka-jp.github.io/automotive-ai-skills/docs/ja/shaken-checklist.html) of our sister project (in Japanese).

### Where this comes from

Read in part on 2026-12-25. If something has changed, please [open an issue](https://github.com/shoka-jp/obd2-mcp/issues).

- What the official app judges: [its manual, chapter 6](https://www.obd.naltec.go.jp/wp-content/uploads/%E3%80%90%E7%89%B9%E5%AE%9ADTC%E7%85%A7%E4%BC%9A%E3%82%A2%E3%83%97%E3%83%AA%E3%80%90Android%E3%80%91%E6%93%8D%E4%BD%9C%E3%83%9E%E3%83%8B%E3%83%A5%E3%82%A2%E3%83%AB%E3%80%916%E7%AB%A0_OBD%E6%A4%9C%E6%9F%BB%E7%B5%90%E6%9E%9C%E3%82%92%E7%A2%BA%E8%AA%8D%E3%81%99%E3%82%8B.pdf)
- Whom it is for: [its page in the app store](https://play.google.com/store/apps/details?id=jp.go.naltec.android.obd&hl=ja)
- The remark on the certificate: [a guide for workshops](https://l11.j-carnet.co.jp/index.php/obd-taishosha/)
- The mode for checks before the inspection: [an explanation for workshops](https://next.broadleaf.co.jp/obd-inspection/)

## 日本語

日本の車検についてのページです。ほかの国の検査では、同じプロンプトに場所を書いて使ってください。

### 車検で見られることと、obd2-mcpで読めるもの

| 車検で見られること | obd2-mcp |
|---|---|
| エンジン警告灯：点いたままだと不合格 | 読めます：`read_dtcs` |
| ABSやエアバッグなど、ほかの警告灯：点いたままだと不合格 | 読めません。エンジンをかけて、メーターを見てください |

新しめの車の一部は、公式のアプリで車を読み取る **OBD検査** も受けます。

| 公式のアプリが判定すること | obd2-mcp |
|---|---|
| バッテリーの電圧 | おおよその値を読めます：`read_battery_voltage` |
| レディネスモニター（車の自己診断が終わっているか） | 読めます：`read_readiness` |
| メーカーが決めた故障コード（特定DTC） | 排出ガス関係のコードは読めます：`read_dtcs`。どれが特定DTCかは分かりません |
| 運転支援やブレーキなどの安全装置 | 読めません |

### 自分の車はOBD検査の対象か

車検証の備考欄を見てください。「OBD検査対象」と書かれた車だけが対象です。2021年10月以降に出た新型車（輸入車は2022年10月以降）です。公式のアプリは整備工場や検査員のためのもので、持ち主が自分で判定することはできません。

### 3〜4週間前にすること

1. [車につなぎ](../README.ja.md#実車への接続)、プロンプト `inspection_check` を選びます。車についての欄に「車検」と年式を書いてください。
2. **警告灯が点いている、またはコードがある：** 車検の当日ではなく、今、整備工場に相談してください。通すためだけにコードを消してもらうのは避けます。故障は残り、自己診断も最初からやり直しになります。
3. **終わっていない自己診断がある**（バッテリー交換のあとなど）：数日、普段どおりに走ってから、もう一度読みます。
4. **車検証に「OBD検査対象」とある：** 整備工場に「車検の前に、OBD確認をしてもらえますか？」と聞いてください。本番の前に確かめるための、公式のアプリのモードです。安全装置も読みます。

灯火類・タイヤ・ブレーキ・書類も同じように大切です。姉妹プロジェクトの[車検前セルフチェックリスト](https://shoka-jp.github.io/automotive-ai-skills/docs/ja/shaken-checklist.html)をご覧ください。

### 出典

2026年12月25日に、一部を読みました。変わったところがあれば、[お知らせください](https://github.com/shoka-jp/obd2-mcp/issues)。

- 公式のアプリが判定すること：[操作マニュアルの6章](https://www.obd.naltec.go.jp/wp-content/uploads/%E3%80%90%E7%89%B9%E5%AE%9ADTC%E7%85%A7%E4%BC%9A%E3%82%A2%E3%83%97%E3%83%AA%E3%80%90Android%E3%80%91%E6%93%8D%E4%BD%9C%E3%83%9E%E3%83%8B%E3%83%A5%E3%82%A2%E3%83%AB%E3%80%916%E7%AB%A0_OBD%E6%A4%9C%E6%9F%BB%E7%B5%90%E6%9E%9C%E3%82%92%E7%A2%BA%E8%AA%8D%E3%81%99%E3%82%8B.pdf)
- アプリの対象者：[アプリの配布ページ](https://play.google.com/store/apps/details?id=jp.go.naltec.android.obd&hl=ja)
- 車検証の備考欄：[整備工場向けの解説](https://l11.j-carnet.co.jp/index.php/obd-taishosha/)
- 車検の前に確かめるモード：[整備工場向けの説明](https://next.broadleaf.co.jp/obd-inspection/)
