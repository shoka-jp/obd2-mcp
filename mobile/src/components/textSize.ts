/**
 * Larger text set on the device. The phone enlarges the text itself; the app
 * only has to give it room, so from this scale on a label and its value are
 * put one above the other instead of side by side.
 */
export const STACK_FROM = 1.3;

export function isLargeText(fontScale: unknown): boolean {
  return typeof fontScale === 'number' && Number.isFinite(fontScale) && fontScale >= STACK_FROM;
}

/**
 * A browser does not enlarge the fixed text sizes of the preview, so the
 * preview can be opened with `?textScale=2` to see the layout a phone would
 * give at that setting. Only values from 1 to 3 are accepted; anything else
 * is ignored. The native app never reads this.
 */
export function previewTextScale(search: unknown): number {
  if (typeof search !== 'string') return 1;
  const value = /[?&]textScale=([0-9]+(?:\.[0-9]+)?)(?:&|$)/.exec(search)?.[1];
  const scale = value === undefined ? 1 : Number(value);
  return scale >= 1 && scale <= 3 ? scale : 1;
}

const SCALED = ['fontSize', 'lineHeight', 'letterSpacing'] as const;

/** The text sizes of one style multiplied by the scale; every other value is left as it is. */
export function scaleText<T extends object>(style: T, scale: number): T {
  if (scale === 1) return style;
  const scaled = { ...style } as Record<string, unknown>;
  for (const key of SCALED) {
    const value = scaled[key];
    if (typeof value === 'number') scaled[key] = value * scale;
  }
  return scaled as T;
}
