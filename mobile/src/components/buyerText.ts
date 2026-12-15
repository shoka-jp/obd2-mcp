import type { Observations } from '../core/session';
import { formatValue, type UnitSystem } from '../core/units';
import { monitorNames, type Language } from './strings';

// Questions for a used-car viewing, built only from what a reading shows.
// The wording follows the server's used_car_check prompt: everything is a
// question for the seller or a point for an inspection, never a verdict, and
// nothing is concluded from a value that could not be read.

const text = {
  ja: {
    permission: '読み取りは売り手の了承を得てから行い、自分の車ではないのでコードは消さないでください。',
    codes: (codes: string) => `コード ${codes} が記録されています。いつから出ているか、点検や修理をしたかを聞いてください。`,
    milDistance: (distance: string) => `警告灯が点いたまま ${distance} 走った記録があります。その間に何をしたかを聞いてください。`,
    permanent: (codes: string) => `消去しても残るコード ${codes} があります。車がこの不具合を検出し、直ったことをまだ確認できていないという意味です（未修理か、修理後の走行がまだ足りないかのどちらか）。この系統の修理記録を見せてもらってください。`,
    clearedWhy: '保存されたコードがないのに、消去しても残るコードがあります。コードをいつ、なぜ消したか（バッテリー交換を含む）を聞いてください。',
    monitors: (names: string) => `自己診断が終わっていない項目があります（${names}）。最近コードを消したか、バッテリーを外したか、修理をしたかを聞いてください。バッテリー交換でも未完了に戻り、普段から1項目（蒸発ガス系など）が終わらない車もあるので、これだけで問題とは言えません。`,
    counters: (parts: string) => `前回コードが消されてからの記録は ${parts} です。数が小さいほど、最近消された（またはバッテリーが外された）ことを示します。`,
    warmups: (n: number) => `暖機 ${n.toLocaleString()} 回`, distance: (distance: string) => `走行 ${distance}`, join: '・',
    permanentUnknown: '消去しても残るコードは取得できませんでした。2010年頃より前の車の多くは対応していません。「なし」という意味ではありません。',
    reread: '試乗のあと、停車してからもう一度読み取ると、前回との違いを比べられます。1回の走行ですべての自己診断が終わるとは限りません。',
    inspection: 'コードが出ていなくても、状態がよいという保証にはなりません。足回りの摩耗、さび、変速機、事故修理など、コードを記録しない不具合は多くあります。購入前点検を専門家に依頼してください。',
  },
  en: {
    permission: 'Read the car only with the seller’s permission, and do not clear codes on a car you do not own.',
    codes: (codes: string) => `Code ${codes} is recorded. Ask since when, and whether it was inspected or repaired.`,
    milDistance: (distance: string) => `The car recorded ${distance} driven with the warning light on. Ask what was done in that time.`,
    permanent: (codes: string) => `Permanent code ${codes} is present. The car detected this fault and has not yet confirmed that it is fixed (either it was not repaired, or it was repaired recently and has not been driven enough). Ask for repair records for that system.`,
    clearedWhy: 'No code is stored, but a permanent code remains. Ask when and why codes were cleared, including a battery change.',
    monitors: (names: string) => `Some self-checks have not finished (${names}). Ask whether codes were cleared, the battery was disconnected or a repair was done recently. A battery change also resets them, and some cars normally leave one check (often the evaporative system) unfinished, so this alone is not a problem.`,
    counters: (parts: string) => `Since codes were last cleared the car recorded ${parts}. The smaller the numbers, the more recently codes were cleared (or the battery was disconnected).`,
    warmups: (n: number) => `${n.toLocaleString()} warm-up${n === 1 ? '' : 's'}`, distance: (distance: string) => distance, join: ' and ',
    permanentUnknown: 'Permanent codes could not be read. Many vehicles built before about 2010 do not offer them. This does not mean there are none.',
    reread: 'After the test drive, park and read again to compare with this reading. One drive may not finish every self-check.',
    inspection: 'A reading without codes is not a clean bill of health. Worn suspension, rust, transmission wear and accident repairs set no code. Ask a professional for a pre-purchase inspection.',
  },
};

export function buyerQuestions(result: Observations, language: Language, units: UnitSystem = 'metric'): string[] {
  const t = text[language];
  const lines = [t.permission];
  const recorded = [...new Set([...(result.stored ?? []), ...(result.pending ?? [])])];
  if (recorded.length) lines.push(t.codes(recorded.join(', ')));
  if (result.milOn === true && result.distanceWithMil !== null && result.distanceWithMil > 0) lines.push(t.milDistance(formatValue(result.distanceWithMil, 'km', units)));
  if (result.permanent === null) lines.push(t.permanentUnknown);
  else if (result.permanent.length) {
    lines.push(t.permanent(result.permanent.join(', ')));
    if (result.stored !== null && result.stored.length === 0) lines.push(t.clearedWhy);
  }
  if (result.monitors && result.monitors.incomplete.length) {
    lines.push(t.monitors(result.monitors.incomplete.map(name => monitorNames[language][name]).join(language === 'ja' ? '、' : ', ')));
  }
  const counters = [
    ...(result.warmupsSinceClear !== null ? [t.warmups(result.warmupsSinceClear)] : []),
    ...(result.distanceSinceClear !== null ? [t.distance(formatValue(result.distanceSinceClear, 'km', units))] : []),
  ];
  if (counters.length) lines.push(t.counters(counters.join(t.join)));
  lines.push(t.reread, t.inspection);
  return lines;
}
