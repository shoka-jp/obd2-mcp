import { hidePlaces } from "./hide.js";
import { usualRole } from "./modules.js";
import { PID_BY_NAME } from "./pids.js";
import { VERSION } from "./version.js";
import { displayValue, type UnitSystem } from "./units.js";

/**
 * A diagnostic report as readable Markdown, in English or Japanese, to save or
 * hand to a workshop. It is rendered from the report alone: values that were
 * unavailable stay visible as unavailable, section errors are shown, and the
 * freeze frame is kept apart from live readings. Only well-formed values are
 * printed (codes, known sensor and monitor names, numbers, timestamps).
 */

export type ReportLanguage = "en" | "ja";

const CODE = /^[PCBU][0-3][0-9A-F]{3}$/;
/** Sensors a report may add because of a code (added_for_codes), by the caution printed with them. */
const ADDED_LEAK = ["evap_purge", "evap_vapor_pressure"];
const ADDED_BANK2_TRIMS = ["stft_b2", "ltft_b2"];
/** The codes that add the bank 2 fuel trims: the caution depends on which kind is present. */
const MISFIRE_CODE = /^P03(?:0[0-9]|1[0-2])$/;
const MIXTURE_CODE = /^P017[1245]$/;
/** The bank 1 catalyst efficiency codes add the bank 1 oxygen sensor voltages. */
const ADDED_BANK1_O2 = ["o2_b1s1_voltage", "o2_b1s2_voltage"];
const CATALYST_CODE = /^P042[0-4]$/;
/** The bank 2 catalyst efficiency codes add the bank 2 oxygen sensor voltages (the names depend on the oxygen sensor layout). */
const ADDED_BANK2_O2 = ["o2_b2s1_voltage", "o2_b2s2_voltage", "o2_b2s1_voltage_pid16", "o2_b2s2_voltage_pid17"];
const CATALYST_BANK2_CODE = /^P043[0-4]$/;
/** Both catalyst efficiency ranges also add the catalyst temperatures of their bank. */
const ADDED_CATALYST_TEMP = ["catalyst_temp_b1s1", "catalyst_temp_b1s2", "catalyst_temp_b2s1", "catalyst_temp_b2s2"];
const ANY_CATALYST_CODE = /^P04[23][0-4]$/;
/** The coolant warm-up and thermostat codes add the run time and the outside air temperature. */
const ADDED_WARMUP = ["run_time", "ambient_temp"];
const WARMUP_CODE = /^P012[568]$/;
/** The mass air flow sensor circuit codes add the intake manifold pressure and the barometric pressure. */
const ADDED_AIRFLOW = ["intake_map", "baro"];
const AIRFLOW_CODE = /^P010[0-4]$/;
/** The oxygen sensor circuit and heater codes of bank 1 (P0130-P0141) and bank 2 (P0150-P0161) add the voltage of that sensor (one of ADDED_BANK1_O2 or ADDED_BANK2_O2). */
const O2_SENSOR_CODE = /^P01(?:3[0-9]|4[01])$/;
const O2_SENSOR_BANK2_CODE = /^P01(?:5[0-9]|6[01])$/;
/** The bank 1 mixture codes (P0171, P0172) and the bank 1 sensor 1 codes (P0130-P0135) add the measured lambda of a wide-range upstream sensor. */
const ADDED_WIDE_RANGE = ["o2_b1s1_lambda", "o2_b1s1_lambda_pid34"];
const WIDE_RANGE_CODE = /^P01(?:3[0-5]|7[12])$/;
/** The exhaust gas recirculation (EGR) codes add the commanded EGR and the EGR error. */
const ADDED_EGR = ["commanded_egr", "egr_error"];
const EGR_CODE = /^P040[0-9]$/;
/** The fuel pressure codes (P0087-P0094) and the fuel rail pressure sensor circuit codes (P0190-P0194) add the fuel pressure values. */
const ADDED_FUEL_PRESSURE = ["fuel_pressure", "fuel_rail_pressure", "fuel_rail_abs_pressure"];
const FUEL_PRESSURE_CODE = /^P0(?:08[7-9]|09[0-4]|19[0-4])$/;
/** The throttle and accelerator pedal position sensor circuit codes (P0120-P0124, P0220-P0229) add the other position values. */
const ADDED_THROTTLE = ["relative_throttle", "throttle_b", "accelerator_pedal", "accelerator_pedal_e"];
const THROTTLE_CODE = /^P0(?:12[0-4]|22[0-9])$/;
/** The intake air temperature sensor circuit codes (P0110-P0114) add the outside air temperature. */
const ADDED_INTAKE_TEMP = ["ambient_temp"];
const INTAKE_TEMP_CODE = /^P011[0-4]$/;
/** A control module: a CAN address, or the sender byte on the older protocols. */
const ADDRESS = /^(?:7E[89A-F]|(?:18DAF1)?[0-9A-F]{2})$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/;

const MONITORS: Record<string, { en: string; ja: string }> = {
  misfire: { en: "Misfire", ja: "失火" },
  fuel_system: { en: "Fuel system", ja: "燃料系統" },
  components: { en: "Comprehensive components", ja: "包括的部品" },
  catalyst: { en: "Catalyst", ja: "触媒" },
  heated_catalyst: { en: "Heated catalyst", ja: "触媒ヒーター" },
  evaporative_system: { en: "Evaporative system (EVAP)", ja: "蒸発ガス（EVAP）系統" },
  secondary_air_system: { en: "Secondary air system", ja: "二次空気系統" },
  // Two meanings of one bit (see REFRIGERANT_NOTE).
  ac_refrigerant: { en: "Particulate filter (GPF, petrol; on older cars A/C refrigerant)", ja: "粒子状物質フィルター（GPF、ガソリン車。古い車ではエアコン冷媒）" },
  oxygen_sensor: { en: "Oxygen sensor", ja: "O2センサー" },
  oxygen_sensor_heater: { en: "Oxygen sensor heater", ja: "O2センサーヒーター" },
  egr_system: { en: "EGR system", ja: "EGR系統" },
  nmhc_catalyst: { en: "NMHC catalyst (diesel)", ja: "NMHC触媒（ディーゼル）" },
  nox_scr: { en: "NOx/SCR aftertreatment (diesel)", ja: "NOx・SCR後処理（ディーゼル）" },
  boost_pressure: { en: "Boost pressure (diesel)", ja: "過給圧（ディーゼル）" },
  exhaust_gas_sensor: { en: "Exhaust gas sensor (diesel)", ja: "排気ガスセンサー（ディーゼル）" },
  pm_filter: { en: "Particulate filter (DPF, diesel)", ja: "粒子状物質フィルター（DPF、ディーゼル）" },
  egr_vvt_system: { en: "EGR/VVT system (diesel)", ja: "EGR・可変バルブ系統（ディーゼル）" },
};

/** The names of the live sensors for people. */
export const sensorName = (name: string, lang: ReportLanguage): string => (lang === "ja" ? SENSORS_JA[name] : undefined) ?? PID_BY_NAME.get(name)?.desc ?? name;

/** The name of a readiness monitor for people. */
export const monitorName = (name: string, lang: ReportLanguage): string => MONITORS[name]?.[lang] ?? name;

const SENSORS_JA: Record<string, string> = {
  engine_load: "エンジン負荷",
  coolant_temp: "冷却水温",
  stft_b1: "短期燃料補正（バンク1）",
  ltft_b1: "長期燃料補正（バンク1）",
  stft_b2: "短期燃料補正（バンク2）",
  ltft_b2: "長期燃料補正（バンク2）",
  intake_map: "吸気管圧力",
  rpm: "エンジン回転数",
  vehicle_speed: "車速",
  timing_advance: "点火時期（上死点前）",
  intake_air_temp: "吸気温",
  maf: "吸入空気量（MAF）",
  throttle: "スロットル開度",
  o2_b1s1_voltage: "O2センサー電圧（バンク1 センサー1）",
  o2_b1s2_voltage: "O2センサー電圧（バンク1 センサー2）",
  o2_b1s1_lambda: "広域O2センサーの実測空燃比（λ、バンク1 センサー1、PID 24）",
  o2_b1s1_lambda_pid34: "広域O2センサーの実測空燃比（λ、バンク1 センサー1、PID 34）",
  o2_b2s1_voltage: "O2センサー電圧（バンク2 センサー1、PID 18）",
  o2_b2s1_voltage_pid16: "O2センサー電圧（バンク2 センサー1、PID 16）",
  o2_b2s2_voltage: "O2センサー電圧（バンク2 センサー2、PID 19）",
  o2_b2s2_voltage_pid17: "O2センサー電圧（バンク2 センサー2、PID 17）",
  o2_b2s1_lambda: "広域O2センサーの実測空燃比（λ、バンク2 センサー1、PID 28）",
  o2_b2s1_lambda_pid26: "広域O2センサーの実測空燃比（λ、バンク2 センサー1、PID 26）",
  o2_b2s1_lambda_pid38: "広域O2センサーの実測空燃比（λ、バンク2 センサー1、PID 38）",
  o2_b2s1_lambda_pid36: "広域O2センサーの実測空燃比（λ、バンク2 センサー1、PID 36）",
  run_time: "エンジン始動からの時間",
  distance_with_mil: "警告灯点灯中の走行距離",
  fuel_level: "燃料残量",
  warmups_since_clear: "コード消去後の暖機回数",
  distance_since_clear: "コード消去後の走行距離",
  baro: "大気圧",
  catalyst_temp_b1s1: "触媒温度（バンク1 センサー1）",
  catalyst_temp_b2s1: "触媒温度（バンク2 センサー1）",
  catalyst_temp_b1s2: "触媒温度（バンク1 センサー2）",
  catalyst_temp_b2s2: "触媒温度（バンク2 センサー2）",
  module_voltage: "制御ユニット電圧",
  ambient_temp: "外気温",
  oil_temp: "エンジン油温",
  fuel_pressure: "燃圧（ゲージ圧）",
  fuel_rail_pressure: "燃料レール圧（ゲージ圧）",
  commanded_egr: "EGR指令値",
  egr_error: "EGR誤差（指令値と実際の差）",
  evap_purge: "EVAPパージ指令値",
  evap_vapor_pressure: "EVAP系統のガソリン蒸気の圧力",
  absolute_load: "絶対負荷",
  commanded_lambda: "目標空燃比（λ）",
  relative_throttle: "相対スロットル開度",
  throttle_b: "スロットル開度（B）",
  accelerator_pedal: "アクセル開度（D）",
  accelerator_pedal_e: "アクセル開度（E）",
  commanded_throttle: "スロットルアクチュエーター指令値",
  time_with_mil: "警告灯点灯中の運転時間",
  time_since_clear: "コード消去後の経過時間",
  ethanol_percent: "燃料のエタノール比率",
  fuel_rail_abs_pressure: "燃料レール圧（絶対圧）",
  relative_accelerator_pedal: "相対アクセル開度",
  injection_timing: "燃料噴射時期",
  driver_demand_torque: "運転者の要求トルク（基準トルク比）",
  actual_torque: "実際のエンジントルク（基準トルク比）",
  reference_torque: "エンジン基準トルク",
  hybrid_battery_remaining: "ハイブリッドバッテリー残量（意味はメーカーによる）",
  fuel_rate: "燃料消費率",
  odometer: "走行距離（エンジンコンピューターの記録）",
};

const T = {
  en: {
    title: "Vehicle diagnostic report",
    simulated: "> **Simulated data.** No real car was connected; these values come from the obd2-mcp mock vehicle.",
    missing: (read: number, all: number) => `> **${read ? `Only ${read}` : "None"} of the ${all} parts of this report could be read; what is missing is unknown, not all right.**`,
    collected: (time: string, adapter: boolean, number?: number) => `Collected ${time}${number !== undefined ? ` (report ${number} of this session)` : ""}${adapter ? " through a generic OBD-II adapter" : ""}.`,
    disclaimer: "These are readings, not a diagnosis: a trouble code shows which test failed, not which part is faulty. The VIN or chassis number is not included.",
    codesHeading: "Warning light and trouble codes",
    mil: "Check-engine light (MIL)",
    on: "on",
    off: "off",
    stored: "Stored codes",
    pending: "Pending codes (detected once, not confirmed)",
    permanent: "Permanent codes (stay until the car confirms a repair)",
    none: "none",
    noneCounted: "none (the car itself counts 0 codes; an older car may send no list when there are none)",
    notWhole: (codes: string, sent: number, count: number | null) =>
      `**not complete** (${count === null ? "a control module counts more codes than it sent" : `the car counts ${count}, but sent ${sent ? `only ${sent}` : "none"}`})${sent ? `: ${codes}` : ""}`,
    noCodes: "No code does not mean no fault. This looks mainly at the engine. It has not looked at brakes, airbags, tires or steering.",
    unavailable: "not available",
    noAnswer: "no answer from the car",
    notAll: "unknown, because not every control module answered",
    modules: "What each control module said",
    role: { engine: "usually the engine", transmission: "usually the transmission" },
    engineByMonitors: (module: string) => `  - ${module} is taken as the engine: no other module lists monitors of an engine.`,
    moduleNames: { mil_on: "light", stored_dtcs: "stored", pending_dtcs: "pending", permanent_dtcs: "permanent" },
    moduleSilent: "no answer",
    partOf: (codes: string, sent: number, count: number | string) => (sent ? `${codes} (only ${sent} of ${count})` : `not sent (it counts ${count})`),
    definedBy: { sae: "SAE", manufacturer: "manufacturer-defined", varies: "definition varies" } as Record<string, string>,
    freezeHeading: "Freeze frame (conditions when the code was stored)",
    freezeNone: "No freeze frame stored.",
    freezeUnknown: "Not available: the car did not answer, which does not confirm that no freeze frame is stored.",
    freezeCode: "Code that stored it",
    freezeNoneIn: (module: string) => `No freeze frame stored in ${module}; this does not cover the other control modules.`,
    freezeOther: (module: string, code: string) => `- ${module} has a freeze frame for ${code}; its values were not read.`,
    liveHeading: "Live data (read now, one sensor at a time)",
    sensor: "Reading",
    value: "Value",
    addedRead: (codes: string, sensors: string, cautions: string) => `- Read in addition to the usual sensors because of ${codes}: ${sensors}.${cautions}`,
    cautionLeak: " One reading does not confirm or rule out a leak.",
    cautionMisfire: " Fuel trims do not show which cylinder misfires.",
    cautionMixture: " Compare the bank 2 fuel trims with bank 1; the comparison does not identify the cause.",
    cautionCatalyst: " One reading of the oxygen sensors does not show whether the catalyst is good or bad.",
    cautionCatalystTemp: " On many cars the catalyst temperature is calculated by the engine control rather than measured, and a temperature does not show whether the catalyst is good or bad. The exhaust system is very hot: do not touch it to check.",
    cautionWarmup: " Set these beside the coolant temperature: a low value is expected shortly after a cold start, and one reading does not show whether the thermostat is faulty.",
    cautionAirflow: " Set these beside the mass air flow reading; one reading does not show whether the air flow sensor is faulty.",
    cautionO2Sensor: " One reading of an oxygen sensor does not show whether the sensor is faulty, and a heater circuit code cannot be judged from the voltage.",
    cautionEgr: " The commanded value is often 0 % with the engine idling or off; one reading does not show whether the EGR valve is faulty.",
    cautionFuelPressure: " Which of these a car answers differs, and the value depends on engine load and on the type of fuel system; one reading does not show whether the pump, the regulator or the pressure sensor is faulty. Fuel lines stay under pressure: do not loosen them to check.",
    cautionThrottle: " Set these beside the throttle position; which of them a car answers differs, and one reading does not show whether a sensor, the wiring or the throttle body is faulty. Do not operate the pedal to check while the car is moving.",
    cautionWideRange: " The engine control holds the measured lambda close to 1 while it can correct the mixture, so a value near 1 does not rule out a problem; one reading does not show whether the sensor is faulty or what the cause is.",
    cautionIntakeTemp: " Set this beside the intake air temperature: with a cold engine that has not run for some hours the two are usually close, and the intake air reads higher once the engine bay is warm; one reading does not show whether the intake air temperature sensor or its wiring is faulty.",
    addedSilent: (codes: string, sensors: string, some: boolean) =>
      some
        ? `- Also asked for, but the car did not answer (many cars do not report it): ${sensors}.`
        : `- Asked for because of ${codes}, but the car did not answer (many cars do not report it): ${sensors}.`,
    readinessHeading: "Readiness monitors",
    readinessFrom: (module: string, others: string) => `- Read from ${module}.${others ? ` The monitors of ${others} are not shown here.` : ""}`,
    complete: "Complete",
    incomplete: "Incomplete",
    notSupported: "Not supported by this car",
    thisCycle: "This drive so far",
    thisCycleDone: (done: number, enabled: number) => `${done} of ${enabled} tests that have started are complete`,
    thisCycleIncomplete: "still running",
    failed: "Not read",
    footer: (version: string) => `Generated by obd2-mcp ${version}. Unavailable values are shown as unavailable, not as normal.`,
  },
  ja: {
    title: "車両診断レポート",
    simulated: "> **模擬データです。** 実車には接続しておらず、obd2-mcpの模擬車両の値です。",
    missing: (read: number, all: number) => `> **このレポートの${all}つの部分のうち、${read ? `${read}つしか` : "1つも"}読めていません。読めなかった所は「異常なし」ではありません。**`,
    collected: (time: string, adapter: boolean, number?: number) => `取得日時：${time}${number !== undefined ? `（このセッションのレポート${number}）` : ""}。${adapter ? "汎用のOBD-IIアダプタで読み取りました。" : ""}`,
    disclaimer: "これは読み取り結果であり、診断ではありません。故障コードが示すのは、異常が見つかった検査です。故障した部品とはかぎりません。車台番号（VIN）は含めていません。",
    codesHeading: "警告灯と故障コード",
    mil: "エンジン警告灯（MIL）",
    on: "点灯",
    off: "消灯",
    stored: "記録されたコード",
    pending: "保留中のコード（1回検出、未確定）",
    permanent: "消去しても残るコード（車が修理を確認するまで残る）",
    none: "なし",
    noneCounted: "なし（車自身が数えているコードは0件です。古い車は、コードがないときに一覧を送らないことがあります）",
    notWhole: (codes: string, sent: number, count: number | null) =>
      `**一覧は不完全です**（${count === null ? "数えている件数より少ないコードしか送ってこない制御ユニットがあります" : `車が数えているのは${count}件、送られてきたのは${sent}件`}）${sent ? `：${codes}` : ""}`,
    noCodes: "コードがなくても、故障がないとは言えません。ここで分かるのは、おもにエンジンのことです。ブレーキ、エアバッグ、タイヤ、ハンドルは見ていません。",
    unavailable: "取得できず",
    noAnswer: "車から応答なし",
    notAll: "不明（応答しなかった制御ユニットがあります）",
    modules: "制御ユニットごとの応答",
    role: { engine: "通常はエンジン", transmission: "通常は変速機" },
    engineByMonitors: (module: string) => `  - ${module}をエンジンとみなしています（エンジンのモニターがあるのは、このユニットだけです）。`,
    moduleNames: { mil_on: "警告灯", stored_dtcs: "記録", pending_dtcs: "保留中", permanent_dtcs: "消去しても残る" },
    moduleSilent: "応答なし",
    partOf: (codes: string, sent: number, count: number | string) => (sent ? `${codes}（${count}件中${sent}件のみ）` : `送信なし（${count}件と数えています）`),
    definedBy: { sae: "SAE定義", manufacturer: "メーカー定義", varies: "定義は車種による" } as Record<string, string>,
    freezeHeading: "フリーズフレーム（コードが記録されたときの状態）",
    freezeNone: "フリーズフレームは記録されていません。",
    freezeUnknown: "取得できず：車から応答がありませんでした。フリーズフレームがないことを示すものではありません。",
    freezeCode: "記録したコード",
    freezeNoneIn: (module: string) => `${module}には、フリーズフレームは記録されていません（ほかの制御ユニットは含みません）。`,
    freezeOther: (module: string, code: string) => `- ${module}には ${code} のフリーズフレームがあります。値は読み取っていません。`,
    liveHeading: "ライブデータ（読み取り時点、1項目ずつ順に取得）",
    sensor: "項目",
    value: "値",
    addedRead: (codes: string, sensors: string, cautions: string) => `- ${codes} があるため、通常の項目に加えて読み取りました：${sensors}。${cautions}`,
    cautionLeak: "1回の値だけでは、漏れの有無は分かりません。",
    cautionMisfire: "燃料補正の値から、失火している気筒は分かりません。",
    cautionMixture: "バンク2の燃料補正はバンク1と見比べるためのもので、比べても原因は特定できません。",
    cautionCatalyst: "O2センサーの1回の値だけでは、触媒の良否は判断できません。",
    cautionCatalystTemp: "触媒温度は、実測ではなくエンジン制御が計算した値である車が多くあります。温度からは触媒の良否は判断できません。排気系は非常に高温になるため、触って確かめないでください。",
    cautionWarmup: "水温と見比べるための値です。冷えた状態で始動した直後は水温が低くて正常で、1回の値だけではサーモスタットの良否は判断できません。",
    cautionAirflow: "吸入空気量と見比べるための値です。1回の値だけではエアフローセンサーの良否は判断できません。",
    cautionO2Sensor: "O2センサーの1回の値だけでは、センサーの良否は判断できません。ヒーター回路のコードは電圧からは分かりません。",
    cautionEgr: "アイドリング中やエンジン停止中は指令値が0%のことが多くあります。1回の値だけではEGRバルブの良否は判断できません。",
    cautionFuelPressure: "どの値に応答するかは車によって異なり、値はエンジン負荷や燃料系統の方式で変わります。1回の値だけでは燃料ポンプ・レギュレーター・圧力センサーの良否は判断できません。燃料配管には圧力がかかっているため、確認のために緩めないでください。",
    cautionThrottle: "スロットル開度と見比べるための値です。どの値に応答するかは車によって異なります。1回の値だけではセンサー・配線・スロットルボディの良否は判断できません。走行中にペダルを操作して確かめないでください。",
    cautionWideRange: "混合気を補正できている間、エンジン制御は実測空燃比（λ）を1付近に保ちます。そのため1に近い値でも問題がないとは言えません。1回の値だけではセンサーの良否や原因は判断できません。",
    cautionIntakeTemp: "吸気温と見比べるための値です。数時間止めて冷えたエンジンでは両者が近いのが普通で、エンジンルームが温まると吸気温のほうが高くなります。1回の値だけでは吸気温センサーや配線の良否は判断できません。",
    addedSilent: (codes: string, sensors: string, some: boolean) =>
      some
        ? `- あわせて要求しましたが、車から応答がありませんでした（多くの車は報告しません）：${sensors}。`
        : `- ${codes} があるため要求しましたが、車から応答がありませんでした（多くの車は報告しません）：${sensors}。`,
    readinessHeading: "レディネスモニター",
    readinessFrom: (module: string, others: string) => `- ${module}から読み取りました。${others ? `${others}のモニターは、ここには含めていません。` : ""}`,
    complete: "完了",
    incomplete: "未完了",
    notSupported: "この車は非対応",
    thisCycle: "今回の走行",
    thisCycleDone: (done: number, enabled: number) => `開始した${enabled}項目のうち${done}項目が完了`,
    thisCycleIncomplete: "実行中",
    failed: "読み取れず",
    footer: (version: string) => `obd2-mcp ${version} で作成。取得できなかった値は「正常」ではなく「取得できず」と表示しています。`,
  },
};

/** Why a section is missing, in a Japanese report. The error text is English and helps nobody at the counter, so other reasons are left out. */
const WHY_JA: Array<[RegExp, string]> = [
  [/asked for more time/, "制御ユニットの応答が間に合いませんでした"],
  [/^Not read: this report had already taken/, "時間がかかったため途中で打ち切りました"],
  [/UNABLE TO CONNECT|BUS INIT/, "車と通信できませんでした"],
  [/^Vehicle returned NO DATA/, "車から応答がありませんでした"],
  [/^The vehicle answered that it does not support/, "車がこの読み取りに対応していません"],
  [/Timeout|unusable|closed|did not accept/, "アダプタが応答しませんでした"],
  [/^(?:Incomplete|Invalid frame)|multi-frame response to "[^"]*"$/, "応答の一部が途中で失われました"],
];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Something that could not be read. Its error stands in a line of the report, so it has no address in it and nothing that Markdown understands. */
function failed(error: unknown): { ok: false; error: string | null } {
  return { ok: false, error: typeof error === "string" ? hidePlaces(error, place => (place === "path" ? "(path)" : "(adapter)")).replace(/[\r\n|`<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) : null };
}

function section(report: Record<string, unknown>, name: string): { ok: true; data: Record<string, unknown> } | ReturnType<typeof failed> {
  const sections = isObject(report.sections) ? report.sections : {};
  const raw = sections[name];
  if (!isObject(raw) || !isObject(raw.data)) return failed(null);
  return raw.is_error === true ? failed(raw.data.error) : { ok: true, data: raw.data };
}

/**
 * What became of each part of a report. "silent" is no failure: many cars never answer for permanent codes or a freeze frame,
 * and their line says so. Reports of older versions have fewer parts.
 */
export function partsOf(report: Record<string, unknown>): Array<"read" | "silent" | "failed"> {
  const sections = isObject(report.sections) ? report.sections : {};
  return ["read_dtcs", "read_permanent_dtcs", "read_freeze_frame", "read_live_data", "read_readiness"].filter(name => name in sections).map(name => {
    const part = section(report, name);
    if (!part.ok) return "failed";
    const { permanent_dtcs, modules, freeze_frame, note, live_data } = part.data;
    if (name === "read_permanent_dtcs") return Array.isArray(permanent_dtcs) || Array.isArray(modules) ? "read" : "silent";
    if (name === "read_freeze_frame") return isObject(freeze_frame) || String(note).startsWith("No freeze frame stored") ? "read" : "silent";
    if (name === "read_live_data") return Object.values(isObject(live_data) ? live_data : {}).some(sensor => isObject(sensor) && "value" in sensor) ? "read" : "failed";
    return "read";
  });
}

/** The car was asked for its codes and named none, and it counts none either. */
function withoutCodes(report: Record<string, unknown>): boolean {
  const said = ["read_dtcs", "read_permanent_dtcs"].flatMap(name => {
    const part = section(report, name);
    return [...(part.ok ? [part.data] : []), ...rowsOf(report, name, "modules")];
  });
  if (said.some(({ dtc_count: count }) => Number(count) > 0)) return false;
  const lists = said.flatMap(({ stored_dtcs, pending_dtcs, permanent_dtcs }) => [stored_dtcs, pending_dtcs, permanent_dtcs]).filter(Array.isArray);
  return lists.length > 0 && lists.every(list => list.length === 0);
}

/** The time on the clock of this computer: whoever gets the report does not think in UTC. In Japan even the date would be wrong until nine. */
export function formatTime(value: unknown): string | null {
  const at = new Date(typeof value === "string" && ISO_TIME.test(value) ? value : NaN);
  if (Number.isNaN(at.getTime())) return null;
  const two = (n: number) => String(n).padStart(2, "0");
  const east = -at.getTimezoneOffset();
  const [hours, minutes] = [Math.floor(Math.abs(east) / 60), Math.abs(east) % 60];
  const zone = east === 0 ? "UTC" : `UTC${east < 0 ? "-" : "+"}${hours}${minutes ? `:${two(minutes)}` : ""}`;
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())} ${zone}`;
}

function unit(u: string): string {
  return u === "degC" ? "°C" : u === "degF" ? "°F" : u === "count" || u === "lambda" ? "" : u;
}

/** A value as a person writes it, for example "89°C" or "12 km". */
export function value(v: number, u: string, system: UnitSystem): string {
  const converted = displayValue(v, u, system);
  const text = String(converted.value);
  const shown = unit(converted.unit);
  return shown ? (shown === "%" || shown === "°C" || shown === "°F" ? `${text}${shown}` : `${text} ${shown}`) : text;
}

export function renderReport(report: Record<string, unknown>, lang: ReportLanguage = "en", system: UnitSystem = "metric"): string {
  const t = T[lang];
  const lines: string[] = [`# ${t.title}`, ""];
  if (report.simulated === true) lines.push(t.simulated, "");
  // Before any value, because a healthy car and one that was hardly read look alike further down. A silent part counts only
  // beside a failed one, as when the ignition is switched off meanwhile.
  const parts = partsOf(report);
  if (parts.includes("failed")) lines.push(t.missing(parts.filter(part => part === "read").length, parts.length), "");
  // One from the report folder is no report "of this session".
  const number = typeof report.session_report_number === "number" && report.loaded_from === undefined ? report.session_report_number : undefined;
  lines.push(t.collected(formatTime(report.started_at) ?? t.unavailable, report.simulated !== true, number), "", t.disclaimer, "");

  const failure = ({ error }: { ok: false; error: string | null }) => {
    if (lang === "en") return `${t.unavailable}${error ? ` (${error})` : ""}`;
    const why = WHY_JA.find(([pattern]) => pattern.test(error ?? ""))?.[1];
    return `${t.unavailable}${why ? `（${why}）` : ""}`;
  };
  const sep = lang === "ja" ? "：" : ": ";

  // Codes
  lines.push(`## ${t.codesHeading}`, "");
  const dtcs = section(report, "read_dtcs");
  const info = (data: Record<string, unknown>) => (isObject(data.code_info) ? data.code_info : {});
  const codes = (list: unknown, data: Record<string, unknown>): string => {
    if (!Array.isArray(list)) return Array.isArray(data.modules) ? t.notAll : t.noAnswer;
    const valid = list.filter((c): c is string => typeof c === "string" && CODE.test(c));
    if (valid.length !== list.length) return t.unavailable;
    if (valid.length === 0) return t.none;
    return valid
      .map(c => {
        const entry = info(data)[c];
        const definition = isObject(entry) && typeof entry.definition === "string" ? t.definedBy[entry.definition] : undefined;
        return definition ? (lang === "ja" ? `${c}（${definition}）` : `${c} (${definition})`) : c;
      })
      .join(lang === "ja" ? "、" : ", ");
  };
  const readiness = section(report, "read_readiness");
  const mil = dtcs.ok && typeof dtcs.data.mil_on === "boolean" ? dtcs.data.mil_on : readiness.ok && typeof readiness.data.mil_on === "boolean" ? readiness.data.mil_on : null;
  lines.push(`- ${t.mil}${sep}${mil === null ? t.unavailable : mil ? `**${t.on}**` : t.off}`);
  const storedCodes = (data: Record<string, unknown>) => {
    // The car counts more codes than it sent. What it sent is never printed as if it were all.
    const { stored_dtcs_incomplete: part, dtc_count: count } = data;
    if (Array.isArray(part)) return t.notWhole(codes(part, data), part.length, !Array.isArray(data.modules) && typeof count === "number" ? count : null);
    const all = codes(data.stored_dtcs, data);
    return all === t.none && data.stored_dtcs_note ? t.noneCounted : all;
  };
  lines.push(`- ${t.stored}${sep}${dtcs.ok ? storedCodes(dtcs.data) : failure(dtcs)}`);
  lines.push(`- ${t.pending}${sep}${dtcs.ok ? codes(dtcs.data.pending_dtcs, dtcs.data) : failure(dtcs)}`);
  const permanent = section(report, "read_permanent_dtcs");
  if (permanent.ok || permanent.error !== null) {
    lines.push(`- ${t.permanent}${sep}${permanent.ok ? codes(permanent.data.permanent_dtcs, permanent.data) : failure(permanent)}`);
  }
  const clean = withoutCodes(report);
  if (clean) lines.push("", t.noCodes);
  const modules = moduleLines(report, lang);
  if (modules.length > 0) lines.push(...(clean ? [""] : []), `- ${t.modules}${sep.trimEnd()}`, ...modules);
  const engine = isObject(report.engine_module) ? report.engine_module.address : undefined;
  if (modules.length > 0 && typeof engine === "string" && ADDRESS.test(engine)) lines.push(t.engineByMonitors(engine));
  lines.push("");

  // Freeze frame
  lines.push(`## ${t.freezeHeading}`, "");
  const freeze = section(report, "read_freeze_frame");
  const freezeModule = freeze.ok && typeof freeze.data.module === "string" && ADDRESS.test(freeze.data.module) ? freeze.data.module : null;
  if (!freeze.ok) {
    lines.push(failure(freeze));
  } else if (freeze.data.freeze_frame === null || !isObject(freeze.data.freeze_frame)) {
    const note = typeof freeze.data.note === "string" ? freeze.data.note : "";
    lines.push(!/^No freeze frame stored/.test(note) ? t.freezeUnknown : freezeModule ? t.freezeNoneIn(moduleLabel(freezeModule, lang)) : t.freezeNone);
  } else {
    const frame = freeze.data.freeze_frame;
    const code = typeof frame.dtc === "string" && CODE.test(frame.dtc) ? frame.dtc : t.unavailable;
    lines.push(`- ${t.freezeCode}${sep}${code}${notEngine(freezeModule)}`, "");
    lines.push(...table(isObject(frame.conditions) ? frame.conditions : {}, lang, system));
  }
  const otherFrames = rowsOf(report, "read_freeze_frame", "other_modules").filter(m => typeof m.dtc === "string" && CODE.test(m.dtc));
  if (otherFrames.length > 0) lines.push("", ...otherFrames.map(m => t.freezeOther(moduleLabel(m.address, lang), String(m.dtc))));
  lines.push("");

  // Live data
  lines.push(`## ${t.liveHeading}`, "");
  const live = section(report, "read_live_data");
  if (!live.ok) lines.push(failure(live));
  else {
    lines.push(...table(isObject(live.data.live_data) ? live.data.live_data : {}, lang, system));
    lines.push(...addedForCodes(live.data.added_for_codes, lang));
  }
  lines.push("");

  // Readiness
  lines.push(`## ${t.readinessHeading}`, "");
  if (!readiness.ok) {
    lines.push(failure(readiness));
  } else {
    const { module } = readiness.data;
    if (typeof module === "string" && ADDRESS.test(module)) {
      const others = rowsOf(report, "read_readiness", "modules").filter(m => m.address !== module && m.reports_monitors === true);
      lines.push(t.readinessFrom(moduleLabel(module, lang), others.map(m => moduleLabel(m.address, lang)).join(lang === "ja" ? "、" : ", ")));
    }
    const monitors = isObject(readiness.data.readiness_monitors) ? readiness.data.readiness_monitors : {};
    const by = (state: string) => Object.keys(MONITORS).filter(name => monitors[name] === state).map(name => MONITORS[name][lang]);
    const row = (label: string, names: string[]) => `- ${label}${sep}${names.length ? names.join(lang === "ja" ? "、" : ", ") : t.none}`;
    lines.push(row(t.incomplete, by("incomplete")), row(t.complete, by("complete")), row(t.notSupported, by("not_supported")));
    const cycle = isObject(readiness.data.this_drive_cycle) ? readiness.data.this_drive_cycle : null;
    if (cycle && typeof cycle.complete_count === "number" && typeof cycle.enabled_count === "number" && isObject(cycle.monitors)) {
      const cycleMonitors = cycle.monitors;
      const running = Object.keys(MONITORS).filter(name => cycleMonitors[name] === "incomplete").map(name => MONITORS[name][lang]);
      const list = running.join(lang === "ja" ? "、" : ", ");
      const detail = !running.length ? "" : lang === "ja" ? `（${t.thisCycleIncomplete}：${list}）` : ` (${t.thisCycleIncomplete}: ${list})`;
      lines.push(`- ${t.thisCycle}${sep}${t.thisCycleDone(cycle.complete_count, cycle.enabled_count)}${detail}`);
    }
    // Many cars do not have this, and then nothing is missing. But if they have it and it could not be read, that has to be said.
    const cycleError = readiness.data.this_drive_cycle_error;
    if (typeof cycleError === "string" && !cycleError.startsWith("Not available")) lines.push(`- ${t.thisCycle}${sep}${failure(failed(cycleError))}`);
  }
  lines.push("", "---", "", t.footer(VERSION), "");
  return lines.join("\n");
}

type ModuleRow = Record<string, unknown> & { address: string };

/** What the control modules said, also when the section failed because one of them could not be read. */
function rowsOf(report: Record<string, unknown>, name: string, key: string): ModuleRow[] {
  const raw = isObject(report.sections) ? report.sections[name] : undefined;
  const rows = isObject(raw) && isObject(raw.data) ? raw.data[key] : undefined;
  return (Array.isArray(rows) ? rows : []).filter((m): m is ModuleRow => isObject(m) && typeof m.address === "string" && ADDRESS.test(m.address));
}

function moduleLabel(address: string, lang: ReportLanguage): string {
  const role = usualRole(address);
  return !role ? address : lang === "ja" ? `${address}（${T.ja.role[role]}）` : `${address} (${T.en.role[role]})`;
}

/** Values are those of the engine module, unless another module is named with them. */
const notEngine = (module: unknown) => (typeof module === "string" && ADDRESS.test(module) && usualRole(module) !== "engine" ? ` (${module})` : "");

/** One line per control module: its warning light state and its codes. */
function moduleLines(report: Record<string, unknown>, lang: ReportLanguage): string[] {
  const t = T[lang];
  const rows = [...rowsOf(report, "read_dtcs", "modules"), ...rowsOf(report, "read_permanent_dtcs", "modules")];
  const names = (said: unknown) => {
    if (!Array.isArray(said) || !said.every(c => typeof c === "string" && CODE.test(c))) return t.unavailable;
    return said.length ? said.join(lang === "ja" ? "、" : ", ") : t.none;
  };
  const shown = (row: ModuleRow, key: string) => {
    const said = row[key];
    if (isObject(row.errors) && key in row.errors) return t.unavailable;
    const part = row.stored_dtcs_incomplete;
    if (key === "stored_dtcs" && Array.isArray(part)) return t.partOf(names(part), part.length, typeof row.dtc_count === "number" ? row.dtc_count : "?");
    if (said === null) return t.moduleSilent;
    if (typeof said === "boolean") return said ? t.on : t.off;
    return names(said);
  };
  return [...new Set(rows.map(row => row.address))].map(address => {
    const said = Object.entries(t.moduleNames).flatMap(([key, name]) => rows.filter(row => row.address === address && key in row).map(row => `${name} ${shown(row, key)}`));
    return `  - ${moduleLabel(address, lang)}${lang === "ja" ? "：" : ": "}${said.join(lang === "ja" ? "／" : "; ")}`;
  });
}

function table(readings: Record<string, unknown>, lang: ReportLanguage, system: UnitSystem): string[] {
  const t = T[lang];
  const rows: string[] = [`| ${t.sensor} | ${t.value} |`, "|---|---|"];
  for (const [name, entry] of Object.entries(readings)) {
    const def = PID_BY_NAME.get(name);
    if (!def) continue;
    const label = sensorName(name, lang);
    const shown = isObject(entry) && typeof entry.value === "number" && Number.isFinite(entry.value) ? value(entry.value, def.unit, system) : t.failed;
    rows.push(`| ${label} | ${shown}${isObject(entry) ? notEngine(entry.module) : ""} |`);
  }
  return rows.length > 2 ? rows : [t.none];
}

/**
 * The sensors a report read in addition to the defaults because of the codes
 * present (added_for_codes), as one or two lines under the live table. Printed
 * only when the codes are well-formed; unknown sensor names are skipped.
 */
function addedForCodes(added: unknown, lang: ReportLanguage): string[] {
  if (!isObject(added) || !Array.isArray(added.codes) || added.codes.length === 0) return [];
  if (!added.codes.every((c): c is string => typeof c === "string" && CODE.test(c))) return [];
  const t = T[lang];
  const comma = lang === "ja" ? "、" : ", ";
  const labels = (list: unknown) =>
    (Array.isArray(list) ? list : [])
      .filter((name): name is string => typeof name === "string" && PID_BY_NAME.has(name))
      .map(name => sensorName(name, lang));
  const read = labels(added.sensors);
  const names = Array.isArray(added.sensors) ? added.sensors : [];
  const codes = added.codes as string[];
  const bank2Trims = names.some(name => ADDED_BANK2_TRIMS.includes(name));
  const cautions =
    (names.some(name => ADDED_LEAK.includes(name)) ? t.cautionLeak : "") +
    (bank2Trims && codes.some(code => MISFIRE_CODE.test(code)) ? t.cautionMisfire : "") +
    (bank2Trims && codes.some(code => MIXTURE_CODE.test(code)) ? t.cautionMixture : "") +
    ((names.some(name => ADDED_BANK1_O2.includes(name)) && codes.some(code => CATALYST_CODE.test(code))) ||
    (names.some(name => ADDED_BANK2_O2.includes(name)) && codes.some(code => CATALYST_BANK2_CODE.test(code)))
      ? t.cautionCatalyst
      : "") +
    (names.some(name => ADDED_CATALYST_TEMP.includes(name)) && codes.some(code => ANY_CATALYST_CODE.test(code)) ? t.cautionCatalystTemp : "") +
    (names.some(name => ADDED_WARMUP.includes(name)) && codes.some(code => WARMUP_CODE.test(code)) ? t.cautionWarmup : "") +
    (names.some(name => ADDED_AIRFLOW.includes(name)) && codes.some(code => AIRFLOW_CODE.test(code)) ? t.cautionAirflow : "") +
    ((names.some(name => ADDED_BANK1_O2.includes(name)) && codes.some(code => O2_SENSOR_CODE.test(code))) ||
    (names.some(name => ADDED_BANK2_O2.includes(name)) && codes.some(code => O2_SENSOR_BANK2_CODE.test(code)))
      ? t.cautionO2Sensor
      : "") +
    (names.some(name => ADDED_EGR.includes(name)) && codes.some(code => EGR_CODE.test(code)) ? t.cautionEgr : "") +
    (names.some(name => ADDED_FUEL_PRESSURE.includes(name)) && codes.some(code => FUEL_PRESSURE_CODE.test(code)) ? t.cautionFuelPressure : "") +
    (names.some(name => ADDED_THROTTLE.includes(name)) && codes.some(code => THROTTLE_CODE.test(code)) ? t.cautionThrottle : "") +
    (names.some(name => ADDED_WIDE_RANGE.includes(name)) && codes.some(code => WIDE_RANGE_CODE.test(code)) ? t.cautionWideRange : "") +
    (names.some(name => ADDED_INTAKE_TEMP.includes(name)) && codes.some(code => INTAKE_TEMP_CODE.test(code)) ? t.cautionIntakeTemp : "");
  const silent = labels(added.not_answered);
  if (read.length === 0 && silent.length === 0) return [];
  const out = [""];
  if (read.length > 0) out.push(t.addedRead(added.codes.join(comma), read.join(comma), cautions));
  if (silent.length > 0) out.push(t.addedSilent(added.codes.join(comma), silent.join(comma), read.length > 0));
  return out;
}
