import { describeDtc, type DtcDefinition, type DtcInfo } from '../core/vendor/dtc-info';
import type { Language } from './strings';

// What a code's numbering says about it, in the app's two languages. The
// vendored describeDtc gives the system, who defines the meaning and, for
// well-known standard ranges, an area. None of this is the code's meaning.

const systems: Record<Language, Record<DtcInfo['system'], string>> = {
  ja: {
    powertrain: 'パワートレイン（エンジン・変速機など）', chassis: 'シャシー（ブレーキ・足回りなど）',
    body: 'ボディ（エアバッグ・空調・電装など）', network: '車内ネットワーク（コンピューター同士の通信）',
  },
  en: {
    powertrain: 'Powertrain (engine, transmission)', chassis: 'Chassis (brakes, suspension, steering)',
    body: 'Body (airbags, climate, electrics)', network: 'Network (communication between control modules)',
  },
};

const definitions: Record<Language, Record<DtcDefinition, string>> = {
  ja: {
    sae: '規格で決められたコード（どのメーカーでも同じ意味）',
    manufacturer: 'メーカーが決めたコード（その車種の資料で確認が必要）',
    varies: '規格のコードかメーカーのコードかは、番号によって変わります',
  },
  en: {
    sae: 'Defined by the standard (the same meaning on every make)',
    manufacturer: 'Defined by the manufacturer (check information for this make and model)',
    varies: 'Standard or manufacturer-defined, depending on the exact number',
  },
};

/** Japanese for every area describeDtc can return; a test checks that none is missing. */
export const areasJa: Record<string, string> = {
  'fuel and air metering and auxiliary emission controls': '燃料・吸気の計量と、補助的な排出ガス制御',
  'fuel and air metering': '燃料・吸気の計量',
  'ignition system or misfire': '点火系または失火',
  'auxiliary emission controls': '補助的な排出ガス制御',
  'vehicle speed, idle control and auxiliary inputs': '車速・アイドル制御・補助入力',
  'computer and output circuits': 'コンピューターと出力回路',
  'transmission': '変速機',
  'hybrid or electric propulsion': 'ハイブリッド・電動の駆動系',
  'auxiliary inputs': '補助入力',
  'network electrical (the data bus itself)': '通信線そのものの電気的な異常',
  'lost communication with a control module': '制御コンピューターとの通信が途絶えた',
  'software incompatibility between control modules': '制御コンピューター同士のソフトウェアが合っていない',
  'invalid data received from a control module': '制御コンピューターから届いたデータの異常',
};

const areaLabel: Record<Language, string> = { ja: '分野', en: 'Area' };

/** Lines to show under a code, or null when the text is not a code this app can classify. */
export function describeCodeLines(code: string, language: Language): string[] | null {
  const info = describeDtc(code);
  if (!info) return null;
  const area = info.area === undefined ? undefined : language === 'ja' ? areasJa[info.area] ?? info.area : info.area;
  return [systems[language][info.system], definitions[language][info.definition],
    ...(area ? [`${areaLabel[language]}: ${area}`] : [])];
}

/** Every distinct code in a reading, in the order the screen shows them. */
export function distinctCodes(lists: (string[] | null)[], extra: string | null): string[] {
  return [...new Set([...lists.flatMap(list => list ?? []), ...(extra ? [extra] : [])])];
}
