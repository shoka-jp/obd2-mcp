import type { Comparison } from '../core/compare';
import { messages, monitorNames, type Language } from './strings';

/** The comparison as short lines, for the results screen and the workshop note. */
export function comparisonLines(comparison: Comparison, language: Language): string[] {
  const t = messages[language];
  const names = (list: Comparison['monitorsReset']) => list.map(name => monitorNames[language][name]).join(t.listSeparator);
  const lines: string[] = [];
  if (comparison.clearedBetween) lines.push(t.compareCleared);
  if (comparison.milChange) lines.push(comparison.milChange === 'on' ? t.compareMilOn : t.compareMilOff);
  for (const { list, added, gone } of comparison.codes) {
    if (added.length) lines.push(`${t[list]}${t.compareAdded}${added.join(', ')}`);
    if (gone.length) lines.push(`${t[list]}${t.compareGone}${gone.join(', ')}`);
  }
  if (comparison.monitorsReset.length) lines.push(`${t.compareReset}${names(comparison.monitorsReset)}`);
  if (comparison.monitorsCompleted.length) lines.push(`${t.compareCompleted}${names(comparison.monitorsCompleted)}`);
  if (!comparison.changed) lines.push(t.compareNone);
  if (comparison.notCompared.length) {
    const labels = { mil: t.warning, stored: t.stored, pending: t.pending, permanent: t.permanent, monitors: t.monitorsTitle };
    lines.push(`${t.compareNotCompared}${comparison.notCompared.map(item => labels[item]).join(t.listSeparator)}`);
  }
  return lines;
}
