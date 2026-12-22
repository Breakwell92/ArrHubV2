import { expect, it } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '@/router';
import { navEntries, settingsSections } from './features';

const router = createAppRouter(createMemoryHistory());
const isFound = (path: string) => router.resolve(path).meta.title !== 'Not found';

it('leads somewhere from every navigation entry and settings section', () => {
  expect(navEntries.map((entry) => entry.label)).toEqual([
    'Films',
    'TV shows',
    'Music',
    'Games',
    'Discover',
    'Requests',
    'Search',
    'Queue',
    'Calendar',
    'Needs attention',
    'AI chat',
    'Health',
    'Feedback',
    'Settings',
  ]);
  expect(navEntries.filter(({ to }) => !isFound(to))).toEqual([]);
  expect(settingsSections.filter(({ path }) => !isFound(`/settings/${path}`))).toEqual([]);
  expect(isFound('/nowhere')).toBe(false);
});

it('fits the bottom bar of a phone', () => {
  const bar = navEntries.filter((entry) => entry.phone === 'bar');
  expect(bar.length).toBeLessThanOrEqual(4);
  for (const { label, shortLabel = label } of bar) expect(shortLabel.length).toBeLessThan(11);
});
