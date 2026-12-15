import { pickUnits, type UnitSystem } from '../core/units';
import type { Language } from './strings';

/** Japanese or Spanish for a device set to that language, English for any other. */
export function pickLanguage(locale: unknown): Language {
  if (typeof locale !== 'string') return 'en';
  return /^ja([-_]|$)/i.test(locale) ? 'ja' : /^es([-_]|$)/i.test(locale) ? 'es' : 'en';
}

/** The switch at the top of the screen goes through the languages in this order. */
export const LANGUAGES: Language[] = ['ja', 'en', 'es'];

export function nextLanguage(language: Language): Language {
  return LANGUAGES[(LANGUAGES.indexOf(language) + 1) % LANGUAGES.length];
}

/** How the switch names a language: always in that language, so it can be found from any other. */
export const languageSwitch: Record<Language, { label: string; hint: string }> = {
  ja: { label: '日本語', hint: '日本語に切り替える' },
  en: { label: 'EN', hint: 'Switch to English' },
  es: { label: 'ES', hint: 'Cambiar a español' },
};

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
