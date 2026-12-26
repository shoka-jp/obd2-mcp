# Phone app prototype / スマートフォンアプリの試作

This source prototype is intended for Android and iPhone. It is **not yet an
App Store or Google Play release**, and it has not been tested with a physical
phone, adapter, or vehicle. The native TCP dependency is reported as untested
on React Native's New Architecture by Expo Doctor; native builds and real
devices need verification before distribution.

The app has three fictional samples (a car with the warning light on, the
same car shortly after its codes were cleared, and that car read again after a
test drive) and experimental read-only connections for a
Wi-Fi ELM327-compatible adapter with a TCP interface or a Bluetooth Low Energy
(BLE) adapter with a supported GATT layout. It shows stored and
pending codes, the warning-light status, selected current values and freeze
frame values when available (the code the record belongs to, engine speed
and coolant temperature and, when the vehicle recorded them, vehicle speed,
calculated engine load, intake air temperature and short- and long-term fuel
trim; a recorded value the vehicle does not return stays unknown, and the
screen notes that these are the values at that moment and that fuel trim by
itself does not show a fault). It also shows how many of the car's readiness
monitors (its own self-checks) have finished and, where the vehicle offers
them, permanent codes and the warm-ups and distance since codes were last
cleared. The current values are the engine speed and coolant temperature
and, where the vehicle offers them, the vehicle speed, calculated engine
load, throttle position, intake and outside air temperature, short- and
long-term fuel trim (bank 1), control module voltage, fuel tank level,
engine oil temperature, the time since the engine was started, intake
manifold pressure (always in kPa), ignition timing advance and the air flow
into the engine, calculated as the server does; a fuel trim number alone does not
tell whether anything is wrong, and the fuel tank level is the vehicle's own
report, which many vehicles do not offer. Before asking for the warm-ups, the distances
and these additional current values it reads which
readings the vehicle says it has, skips the others and names them as not
offered by the vehicle rather than as failed reads. Under the codes it says what each code's numbering tells (the
system, whether the standard or the manufacturer defines it, and the area of
well-known standard ranges), not what the code means. When a vehicle is read
again, for example after a test drive, the results start with what changed
since the previous reading: the warning light, codes that appeared or
disappeared, self-checks that finished or were reset, and whether the changes
are consistent with codes having been cleared in between. The previous
reading is kept in memory until the app is closed and is not saved or sent.
On request, the results add questions for a used-car viewing, built only from
what the reading shows and worded as questions for the seller, following the
server's `used_car_check` prompt; they are not a verdict on the car.
Missing, inconsistent and unsupported responses remain unknown. It can open the system sharing sheet with a workshop note.
The app does not request a VIN, clear codes, contact an AI service or
automatically send readings. A code is not a diagnosis. Do not operate while
driving; use a qualified professional for safety-critical work.

BLE scanning lists nearby devices; the user must choose and confirm their own
adapter. No device is connected automatically. The current BLE layouts are
FFF0/FFF1/FFF2, FFE0/FFE1, 18F0/2AF0/2AF1 and Nordic UART. These are protocol
implementations, not a compatibility guarantee: the prototype has not been
tested on a physical phone or adapter. Classic Bluetooth, USB and other
protocols are not implemented. BLE is distinct from classic Bluetooth; the
adapter's documentation must explicitly indicate BLE support.

Android 12+ asks for nearby-device access. On Android 11 and earlier, BLE
scanning requires location permission; the app does not obtain or derive the
phone's location. Scanning and device connections stop when the app goes to
the background. The Wi-Fi IP and port are examples, not compatibility
guarantees; the two factory settings offered on the Wi-Fi screen are the same
addresses the server tries, and the adapter's own instructions take priority.
The colours follow the light or dark setting of the device (text keeps a
contrast of at least 4.5:1 in both, checked by a test; seen only in the
browser preview so far, not on a phone). With larger text set on the device
(from 1.3 times the usual size), each value on the result screen goes under
its label instead of beside it. A browser does not enlarge the preview's
text, so a test opens the preview with `?textScale=2` to check that layout;
it has not been seen on a phone with the system setting. The current-values
card starts with the engine speed, coolant temperature, vehicle speed, fuel
trim and control module voltage; a button on the card shows the other values
and puts them away again. The vehicle is asked for the same values either
way, and the workshop note always lists all of them.

The app starts in Japanese on a device set to Japanese, in Spanish on a
device set to Spanish and in English otherwise; the switch at the top goes
through the three languages. The Spanish text is a translation that has not
been reviewed by a native speaker. Temperatures, speeds and
distances are shown in °C, km/h and km, or in °F, mph and miles on a device
set to the United States region; a button on the result screen switches
between the two, and the workshop note uses the units on screen. The
conversion is the server's (`OBD2MCP_UNITS=imperial`). Some phones may lose Internet access while on an adapter's Wi-Fi.
iPhone may ask for Bluetooth or local-network access. Use only devices and
networks you trust.

The current Expo/React Native defaults target Android SDK 36. Before targeting
SDK 37 or later, add and verify Android's `ACCESS_LOCAL_NETWORK` runtime
permission flow; Android 17 enforces this permission for apps targeting 37+.

## Development

Use Node.js 22 or 24. From this directory:

```bash
npm ci
npm test
npm run typecheck
npm run lint
npx expo export --platform all
```

The CI workflow also exercises the phone's command queue and parser over a
real local TCP stream with the independently maintained, MIT-licensed
[elmulator](https://github.com/qadanm/elmulator). It tests a fictional
headerless response and rejects unexpected header-bearing responses as
unknown. To run that optional check locally:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install --only-binary=:all: --require-hashes -r tests/elmulator-requirements.txt
.venv/bin/python -m elmulator validate tests/fixtures/headerless.scenario.json
ELMULATOR_PYTHON=.venv/bin/python npm run test:elmulator
```

This Node TCP test does not exercise the phone's native socket module or
replace testing with a real adapter and vehicle. The simulator is a test-only
dependency and is not bundled in the app.

The browser export is **sample-only**; it cannot connect to an adapter. The
TCP and BLE libraries contain native code, so real connections require a custom native
development build; Expo Go alone is insufficient. To create local builds use
`npx expo run:android` with Android Studio/SDK or `npx expo run:ios` with Xcode
on macOS. iPhone device distribution also requires appropriate Apple signing.
The sample application identifiers in `app.json` must be reviewed for the
maintainer's accounts before distribution.

The ELM and DTC parsers and the code-format module in `src/core/vendor/` are
copied from the server at the repository root. A test checks that they remain identical; update and review
both copies together. The application additionally applies an allowlist that
excludes mode 04, mode 09 and arbitrary commands. Mode 0A is allowed because
it only lists permanent codes, and the Mode 02 requests only return values
the vehicle recorded with a code. The formulas for the additional current values
in `src/core/liveValues.ts` are checked against the server's `src/pids.ts` by
a test, and the unit conversions in `src/core/units.ts` against the server's
`src/units.ts`.

The app icon is rendered from the companion Automotive AI Skills project logo.

## References for future connections

- [shinyorg/obd](https://github.com/shinyorg/obd) separates Wi-Fi, BLE and
  classic Bluetooth transports. Generic classic Bluetooth support should not
  be assumed on iPhone.
- [react-native-ble-plx](https://github.com/dotintent/react-native-ble-plx)
  provides this prototype's BLE scanning and transport. It does not cover
  classic Bluetooth; its behavior with physical devices is unverified.
- [ReDrive](https://github.com/iUnreallx/ReDrive) is a reference for adapter
  selection and a demo mode. Its GPL-3.0 source is not included here.

## 日本語

Android・iPhone向けの**ソースコード段階の試作**です。ストアでは配布しておらず、実際のスマホ・アダプター・車両での検証もまだです。通信ライブラリは新しいReact Native構成での互換性が未確認と報告されているため、配布前に両OSのビルドと実機確認が必要です。

架空のサンプル3種類（警告灯が点いている車、コードが消された直後の同じ車、その車を試乗後にもう一度読んだ状態）を見たり、TCP対応のWi-Fi型または対応する通信方式のBluetooth LE型ELM327互換アダプターから、保存・保留コード、警告灯、取得できた現在値と記録時の値を読み取ったりする設計です。記録時の値は、記録のきっかけとなったコード、エンジン回転数、冷却水温と、車が記録していれば車速、エンジン負荷、吸気温度、燃料補正（短期・長期）です（車が返さない値は「不明」のままにします。画面には、記録された瞬間の値であること、燃料補正だけでは故障かどうかを決められないことを添えます）。車の自己診断（レディネスモニター）がいくつ完了しているかと、車が対応していれば、消去しても残るコード、前回のコード消去からの暖機回数と走行距離も表示します。現在値はエンジン回転数と冷却水温に加え、車が対応していれば車速、エンジン負荷、スロットル開度、吸気温度、外気温、燃料補正（短期・長期、バンク1）、制御装置の電圧、燃料残量、エンジン油温、エンジン始動からの時間、吸気管の圧力（単位は常にkPa）、点火時期（進角）、吸入空気量も表示します（計算式はサーバーと同じです。燃料補正の数値だけでは故障かどうかは分かりません）。暖機回数、走行距離、追加の現在値は、車が「対応している」と答えた項目だけを問い合わせ、対応していない項目は取得失敗ではなく「この車にはない項目」と表示します。コードの下には、番号の付け方から分かること（系統、規格のコードかメーカーのコードか、よく知られた範囲の分野）を示しますが、コードの意味そのものではありません。試乗の前後などで同じ車をもう一度読み取ると、前回との違い（警告灯、出た・なくなったコード、完了した・未完了に戻った自己診断、あいだにコードが消されたと考えられるか）を最初に表示します。前回の記録はアプリを閉じるまでメモリー上にだけ残り、保存も送信もしません。希望すれば、中古車を見に行くときに売り手へ聞くことを、読み取れた内容だけから組み立てて表示します（サーバーの `used_car_check` プロンプトに沿った質問で、車の良し悪しの判定ではありません）。取得できない値は「不明」として扱い、整備士向けメモを端末の共有画面で共有できます。車台番号は取得せず、コード消去やAIへの自動送信も行いません。コードだけでは故障を確定できません。運転中は操作せず、安全に関わる作業は専門家に依頼してください。

Bluetooth LEは試作段階で、機器を検索後、利用者が自分の診断機を選んで確認してから接続します。従来型BluetoothやUSBは未対応です。BLEと従来型Bluetoothは別方式のため、診断機の説明書でBLEへの対応を確認してください。Android 12以降では付近のデバイスの許可、Android 11以前では検索に位置情報の許可が必要ですが、アプリは位置情報を取得・推定しません。アプリを離れると検索・接続を終了します。

IPアドレスとポートは機器ごとに異なり、表示例は対応を保証しません。Wi-Fiの画面で選べる2つの初期設定はサーバーが試すものと同じアドレスで、機器の説明書の値を優先してください。画面の色は端末のライト／ダーク設定に従います（どちらでも文字のコントラスト比 4.5:1 以上をテストで確認。確認できているのはブラウザー版のみで、スマホ実機では未確認です）。端末の文字サイズを大きくしているとき（通常の1.3倍以上）は、結果画面の各項目で値を見出しの横ではなく下に表示します（ブラウザーは試作画面の文字を拡大しないため、テストでは `?textScale=2` を付けて開き、その配置を確認しています。スマホ実機の文字サイズ設定では未確認です）。「現在の値」のカードは、はじめはエンジン回転数・冷却水温・車速・燃料補正・制御装置の電圧だけを表示し、カード内のボタンでほかの値を表示したり閉じたりできます（車への問い合わせは変わらず、整備相談メモには常にすべての値を書きます）。端末の言語が日本語なら日本語、スペイン語ならスペイン語、それ以外は英語で始まり、画面上部のボタンで3つの言語を順に切り替えられます（スペイン語は翻訳で、ネイティブによる確認はまだです）。温度・速度・距離は °C・km/h・km で表示し、端末の地域が米国のときは °F・mph・マイルで始まります。結果画面のボタンで切り替えられ、整備士向けメモも画面と同じ単位になります（換算はサーバーの `OBD2MCP_UNITS=imperial` と同じで、テストで照合しています）。診断機のWi-Fi接続中はインターネットが使えない場合があり、iPhoneではBluetoothやローカルネットワークへのアクセス許可が必要になることがあります。信頼できる機器とネットワークで使用してください。

現在のExpo/React Nativeの標準設定はAndroid SDK 36を対象とします。SDK 37以降を対象にする前に、Android 17のローカルネットワーク権限の要求と拒否時の動作を実装・検証してください。

上の開発コマンドでサンプルと通信処理を検証できます。ブラウザー版はサンプル専用です。実機接続には独自のネイティブ開発ビルドが必要で、Expo Goだけでは使えません。AndroidにはAndroid Studio/SDK、iOSのローカルビルドにはmacOSとXcodeが必要です。iPhoneへの配布にはAppleの署名も必要です。`app.json`の識別子は配布前に確認してください。

上記の追加コマンドでは、MITライセンスの独立した[elmulator](https://github.com/qadanm/elmulator)を使い、架空の診断機とTCP通信して読み取りや予想外の応答を検証できます。このテストはスマホの通信ライブラリや実車・実機の代わりにはなりません。

BLEの対応状況は機種ごとに異なります。上記の通信方式は実装上の対象であり、実機での動作保証ではありません。
