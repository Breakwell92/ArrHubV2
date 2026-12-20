import { expect, it } from 'vitest';
import { describeVerdict, formatAgo, formatEta, formatPercent, formatSpeed } from './format';
import { verdict } from './fixtures';

it('writes speed and time left as people read them', () => {
  expect(formatSpeed(9_000_000)).toBe('9.0 MB/s');
  expect(formatEta(45)).toBe('45 s');
  expect(formatEta(240)).toBe('4 min');
  expect(formatEta(3900)).toBe('1 h 5 min');
  expect(formatEta(7200)).toBe('2 h');
  expect(formatEta(5 * 86_400)).toBe('5 days');
});

it('rounds progress down, so 100% means done', () => {
  expect(formatPercent(0.999)).toBe('99%');
  expect(formatPercent(1)).toBe('100%');
});

it('says how long ago', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  expect(formatAgo('2026-12-20T11:59:30Z', now)).toBe('just now');
  expect(formatAgo('2026-12-20T11:55:00Z', now)).toBe('5 min ago');
  expect(formatAgo('2026-12-20T09:00:00Z', now)).toBe('3 h ago');
  expect(formatAgo('2026-12-19T09:00:00Z', now)).toBe('yesterday');
  expect(formatAgo('2026-12-16T12:00:00Z', now)).toBe('4 days ago');
});

it('names the languages a check found', () => {
  expect(describeVerdict({ ...verdict(['en', 'ja']), subtitleLanguages: ['en'] } as never)).toBe(
    'Audio en, ja · Subtitles en',
  );
});
