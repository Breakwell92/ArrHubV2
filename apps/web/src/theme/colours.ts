type Rgb = readonly [number, number, number];
type Theme = 'light' | 'dark';

/** theme.css's --background, for the browser's own bars. */
export const pageColours = { light: '#f6f5f2', dark: '#0c0b09' } as const;

// theme.css's --secondary: the surface in each theme on which coloured text is hardest to read.
const hardestSurfaces = { light: '#e9e8e3', dark: '#201f1b' } as const;

const readable = 4.5; // WCAG AA for text

const toRgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

const toHex = (rgb: Rgb): string =>
  `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;

const mix = (from: Rgb, to: Rgb, amount: number): Rgb => [
  from[0] + (to[0] - from[0]) * amount,
  from[1] + (to[1] - from[1]) * amount,
  from[2] + (to[2] - from[2]) * amount,
];

const luminance = (rgb: Rgb): number => {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
};

/** The WCAG contrast ratio between two #rrggbb colours, from 1 to 21. */
export const contrast = (one: string, other: string): number => {
  const first = luminance(toRgb(one)) + 0.05;
  const second = luminance(toRgb(other)) + 0.05;
  return first > second ? first / second : second / first;
};

/** The background of a selected item: the accent at 14% over the surface. */
export const tint = (accent: string, theme: Theme): string =>
  toHex(mix(toRgb(hardestSurfaces[theme]), toRgb(accent), 0.14));

/** Moves the accent towards black or white until it can be read as text on its own tint. */
const readableText = (accent: string, theme: Theme): string => {
  const background = tint(accent, theme);
  const end: Rgb = theme === 'light' ? [0, 0, 0] : [255, 255, 255];
  for (let amount = 0; amount < 1; amount += 0.02) {
    const colour = toHex(mix(toRgb(accent), end, amount));
    if (contrast(colour, background) >= readable) return colour;
  }
  return toHex(end);
};

/** The CSS variables that follow from an accent. Any accent gives readable text in both themes. */
export const accentVariables = (accent: string) => ({
  '--primary': accent,
  // One of the two always has a contrast of at least 4.5.
  '--primary-foreground':
    contrast(accent, '#000000') >= contrast(accent, '#ffffff') ? '#000000' : '#ffffff',
  '--brand-light': readableText(accent, 'light'),
  '--brand-dark': readableText(accent, 'dark'),
});
