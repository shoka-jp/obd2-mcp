// Every colour the screens use, once for a light and once for a dark device setting.
// tests/theme.test.ts checks that each text colour keeps a contrast of at least 4.5:1
// against every surface it is drawn on.

export type Scheme = 'light' | 'dark';

export interface Palette {
  /** The screen behind the cards. */
  bg: string;
  card: string;
  cardBorder: string;
  /** Lines between rows inside a card. */
  hairline: string;
  /** Titles, values and typed text. */
  strong: string;
  body: string;
  /** Hints, footnotes and row labels. */
  muted: string;
  /** Small numbered labels above titles. */
  accent: string;
  primary: string;
  onPrimary: string;
  /** Text that acts as a link, and the outline of the chosen setting. */
  link: string;
  secondaryBg: string;
  secondaryBorder: string;
  secondaryText: string;
  noticeBg: string;
  noticeText: string;
  /** The amber note written straight on the screen or a card. */
  caution: string;
  error: string;
  inputBg: string;
  inputBorder: string;
  hero: string;
  heroTitle: string;
  heroBody: string;
  heroAccent: string;
  heroMeta: string;
  heroBadge: string;
  heroBadgeBorder: string;
  heroDot: string;
}

const hero = {
  heroTitle: '#ffffff', heroBody: '#d6e8e3', heroAccent: '#8be2cb', heroMeta: '#9ed8ca',
  heroBadge: '#d0f4e8', heroBadgeBorder: '#547d75', heroDot: '#6ee1c1',
};

export const palettes: Record<Scheme, Palette> = {
  light: {
    bg: '#f4f6f3', card: '#ffffff', cardBorder: '#dfe8e3', hairline: '#edf2ee',
    strong: '#193b42', body: '#425d60', muted: '#536e6a', accent: '#1f7564',
    primary: '#087968', onPrimary: '#ffffff', link: '#087968',
    secondaryBg: '#ecf5f0', secondaryBorder: '#b9d9ce', secondaryText: '#176455',
    noticeBg: '#fff3d7', noticeText: '#654b24', caution: '#795422', error: '#9b322d',
    inputBg: '#f6faf8', inputBorder: '#b9ceca',
    hero: '#102d37', ...hero,
  },
  dark: {
    bg: '#0d1a1c', card: '#152629', cardBorder: '#26393c', hairline: '#223437',
    strong: '#e6f1ee', body: '#bccdc9', muted: '#9bb0ab', accent: '#6fd3ba',
    primary: '#087968', onPrimary: '#ffffff', link: '#6fd3ba',
    secondaryBg: '#1b3233', secondaryBorder: '#33564f', secondaryText: '#9fe0cf',
    noticeBg: '#3a2f17', noticeText: '#f3deb0', caution: '#e2bd7c', error: '#ff9d94',
    inputBg: '#101f21', inputBorder: '#3b5553',
    hero: '#12333d', ...hero,
  },
};

/** The device setting, or light when the device does not say. */
export function schemeOf(setting: string | null | undefined): Scheme {
  return setting === 'dark' ? 'dark' : 'light';
}

/** Each text colour with the surfaces it is drawn on. */
export const TEXT_ON: [keyof Palette, (keyof Palette)[]][] = [
  ['strong', ['bg', 'card', 'inputBg', 'secondaryBg']],
  ['body', ['bg', 'card']],
  ['muted', ['bg', 'card', 'inputBg', 'secondaryBg']],
  ['accent', ['bg', 'card']],
  ['link', ['bg', 'card']],
  ['onPrimary', ['primary']],
  ['secondaryText', ['secondaryBg']],
  ['noticeText', ['noticeBg']],
  ['caution', ['bg', 'card']],
  ['error', ['bg', 'card']],
  ['heroTitle', ['hero']],
  ['heroBody', ['hero']],
  ['heroAccent', ['hero']],
  ['heroMeta', ['hero']],
  ['heroBadge', ['hero']],
];

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio of two #rrggbb colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
