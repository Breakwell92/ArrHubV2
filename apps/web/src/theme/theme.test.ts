import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { beforeEach, expect, it, vi } from 'vitest';

const root = document.documentElement;
const boot = readFileSync(`${import.meta.dirname}/../../public/theme-boot.js`, 'utf8');

const setSystem = (dark: boolean) => {
  const query = Object.assign(new EventTarget(), { matches: dark });
  vi.stubGlobal('matchMedia', () => query);
  return (next: boolean) => {
    query.matches = next;
    query.dispatchEvent(new Event('change'));
  };
};

const start = async () => {
  vi.resetModules();
  const { startTheme, useTheme } = await import('./theme');
  startTheme();
  return useTheme();
};

beforeEach(() => {
  localStorage.clear();
  root.removeAttribute('style');
  delete root.dataset['theme'];
});

it('follows the system until a theme is chosen', async () => {
  const changeSystem = setSystem(true);
  const theme = await start();
  expect(root.dataset['theme']).toBe('dark');
  changeSystem(false);
  expect(root.dataset['theme']).toBe('light');
  theme.setMode('dark');
  expect(root.dataset['theme']).toBe('dark');
  changeSystem(false);
  expect(root.dataset['theme']).toBe('dark');
});

it('is the same after a reload, before and after the app starts', async () => {
  setSystem(true);
  const theme = await start();
  theme.setMode('light');
  theme.setAccent('#f97316');
  const style = root.getAttribute('style');
  expect(style).toContain('#f97316');

  root.removeAttribute('style');
  delete root.dataset['theme'];
  runInThisContext(boot);
  expect(root.dataset['theme']).toBe('light');
  expect(root.getAttribute('style')).toBe(style);

  const reloaded = await start();
  expect(reloaded.mode.value).toBe('light');
  expect(reloaded.accent.value).toBe('#f97316');
});

it.each(['null', '{broken', '{"mode":"blue","accent":"red"}'])(
  'uses the defaults if %s is stored',
  async (stored) => {
    setSystem(false);
    localStorage.setItem('arrhub.theme', stored);
    runInThisContext(boot);
    expect(root.dataset['theme']).toBe('light');
    const theme = await start();
    expect(theme.mode.value).toBe('system');
    expect(theme.accent.value).toBe('#22c55e');
  },
);
