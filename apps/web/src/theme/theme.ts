import { readonly, shallowRef, watch } from 'vue';
import { accentVariables, pageColours } from './colours';

export const themeModes = ['light', 'dark', 'system'] as const;
export type ThemeMode = (typeof themeModes)[number];

/** v1 desktop's accents. The first is the default. */
export const accentPresets = [
  { name: 'Green', value: '#22c55e' },
  { name: 'Blue', value: '#38bdf8' },
  { name: 'Purple', value: '#a78bfa' },
  { name: 'Orange', value: '#f97316' },
] as const;

// public/theme-boot.js reads this before the first paint, so keep the two in step.
const storageKey = 'arrhub.theme';

const readStored = (): { mode: ThemeMode; accent: string } => {
  let stored: { mode?: unknown; accent?: unknown } = {};
  try {
    stored = (JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}) as typeof stored;
  } catch {
    // Unreadable, so use the defaults.
  }
  const { mode, accent } = stored;
  return {
    mode: themeModes.find((known) => known === mode) ?? 'system',
    accent:
      typeof accent === 'string' && /^#[0-9a-f]{6}$/i.test(accent)
        ? accent
        : accentPresets[0].value,
  };
};

const mode = shallowRef<ThemeMode>('system');
const accent = shallowRef<string>(accentPresets[0].value);

/** Applies the stored theme and keeps it up to date. Call it once, before mounting the app. */
export const startTheme = () => {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;

  const applyMode = () => {
    const dark = mode.value === 'system' ? systemDark.matches : mode.value === 'dark';
    const theme = dark ? 'dark' : 'light';
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pageColours[theme]);
  };

  ({ mode: mode.value, accent: accent.value } = readStored());
  applyMode();
  systemDark.addEventListener('change', applyMode);

  watch(
    [mode, accent],
    () => {
      applyMode();
      const variables = accentVariables(accent.value);
      for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
      const stored = { mode: mode.value, accent: accent.value, variables };
      localStorage.setItem(storageKey, JSON.stringify(stored));
    },
    { flush: 'sync' },
  );
};

export const useTheme = () => ({
  mode: readonly(mode),
  accent: readonly(accent),
  setMode: (value: ThemeMode) => {
    mode.value = value;
  },
  /** Takes a #rrggbb colour. */
  setAccent: (value: string) => {
    accent.value = value;
  },
});
