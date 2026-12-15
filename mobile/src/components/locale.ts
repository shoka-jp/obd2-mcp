import { pickUnits, type UnitSystem } from '../core/units';
import type { Language } from './strings';

/** Japanese for a Japanese device language, English for any other. */
export function pickLanguage(locale: unknown): Language {
  return typeof locale === 'string' && /^ja([-_]|$)/i.test(locale) ? 'ja' : 'en';
}

/**
 * A browser reports its language in navigator.language; the native app has
 * no such value and uses the locale of the built-in date formatter.
 */
function deviceLocale(): string {
  const browser = (globalThis.navigator as { language?: unknown } | undefined)?.language;
  return typeof browser === 'string' && browser ? browser : Intl.DateTimeFormat().resolvedOptions().locale;
}

/** The language the app starts in. The switch at the top of the screen changes it. */
export function deviceLanguage(): Language {
  try { return pickLanguage(deviceLocale()); } catch { return 'ja'; }
}

/** The units the app starts in. The switch on the result screen changes them. */
export function deviceUnits(): UnitSystem {
  try { return pickUnits(deviceLocale()); } catch { return 'metric'; }
}
