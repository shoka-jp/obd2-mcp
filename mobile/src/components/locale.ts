import type { Language } from './strings';

/** Japanese for a Japanese device language, English for any other. */
export function pickLanguage(locale: unknown): Language {
  return typeof locale === 'string' && /^ja([-_]|$)/i.test(locale) ? 'ja' : 'en';
}

/**
 * The language the app starts in. The switch at the top of the screen changes
 * it. A browser reports its language in navigator.language; the native app has
 * no such value and uses the locale of the built-in date formatter.
 */
export function deviceLanguage(): Language {
  try {
    const browser = (globalThis.navigator as { language?: unknown } | undefined)?.language;
    return pickLanguage(typeof browser === 'string' && browser ? browser : Intl.DateTimeFormat().resolvedOptions().locale);
  } catch { return 'ja'; }
}
