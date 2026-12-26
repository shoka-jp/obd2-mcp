import type { MonitorName } from './monitors';
import type { Observations } from './session';

// What changed between two readings of the same vehicle, for example before
// and after a test drive. Only items known in both readings are compared; the
// rest are listed as not compared rather than treated as unchanged.

export type ComparedItem = 'mil' | 'stored' | 'pending' | 'permanent' | 'monitors';
export type CodeList = 'stored' | 'pending' | 'permanent';

export type Comparison = {
  /** The warning light came on or went off; null when unchanged or not comparable. */
  milChange: 'on' | 'off' | null;
  /** Only the lists that changed. */
  codes: { list: CodeList; added: string[]; gone: string[] }[];
  monitorsCompleted: MonitorName[];
  /** Monitors that were complete and are unfinished again. */
  monitorsReset: MonitorName[];
  /**
   * The counters since the last clear went down, or monitors were reset while
   * a stored code disappeared or the warning light went off: consistent with
   * codes being cleared between the readings.
   */
  clearedBetween: boolean;
  notCompared: ComparedItem[];
  changed: boolean;
};

const CODE_LISTS: CodeList[] = ['stored', 'pending', 'permanent'];

export function compareObservations(earlier: Observations, later: Observations): Comparison {
  const notCompared: ComparedItem[] = [];
  let milChange: Comparison['milChange'] = null;
  if (earlier.milOn === null || later.milOn === null) notCompared.push('mil');
  else if (earlier.milOn !== later.milOn) milChange = later.milOn ? 'on' : 'off';

  const codes: Comparison['codes'] = [];
  for (const list of CODE_LISTS) {
    const before = earlier[list];
    const after = later[list];
    if (before === null || after === null) { notCompared.push(list); continue; }
    const added = after.filter(code => !before.includes(code));
    const gone = before.filter(code => !after.includes(code));
    if (added.length || gone.length) codes.push({ list, added, gone });
  }

  let monitorsCompleted: MonitorName[] = [];
  let monitorsReset: MonitorName[] = [];
  const before = earlier.monitors;
  const after = later.monitors;
  if (before === null || after === null) notCompared.push('monitors');
  else {
    monitorsCompleted = before.incomplete.filter(name => after.supported.includes(name) && !after.incomplete.includes(name));
    monitorsReset = after.incomplete.filter(name => before.supported.includes(name) && !before.incomplete.includes(name));
  }

  const dropped = (a: number | null, b: number | null) => a !== null && b !== null && b < a;
  const counterDrop = dropped(earlier.warmupsSinceClear, later.warmupsSinceClear)
    || dropped(earlier.distanceSinceClear, later.distanceSinceClear);
  const storedGone = codes.some(entry => entry.list === 'stored' && entry.gone.length > 0);
  const clearedBetween = counterDrop || (monitorsReset.length > 0 && (storedGone || milChange === 'off'));

  const changed = milChange !== null || codes.length > 0 || monitorsCompleted.length > 0
    || monitorsReset.length > 0 || clearedBetween;
  return { milChange, codes, monitorsCompleted, monitorsReset, clearedBetween, notCompared, changed };
}
