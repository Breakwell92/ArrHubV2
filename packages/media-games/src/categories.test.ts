import type { IndexerCapabilities } from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { applyOverrides, gameCategories, withPlatformCategories } from './categories.js';

const capabilities: IndexerCapabilities = {
  categories: [
    { id: 2000, name: 'Movies', mediaTypes: ['film'], platforms: [] },
    { id: 1000, name: 'Console', mediaTypes: ['game'], platforms: ['switch', 'ps4'] },
    { id: 1090, name: 'Console/Other', mediaTypes: ['game'], platforms: ['snes'] },
    { id: 4050, name: 'PC/Games', mediaTypes: ['game'], platforms: ['windows'] },
  ],
  filmIds: [],
  episodeIds: [],
};
const changed = new Map([
  [1090, ['switch', 'snes'] as const],
  [1000, [] as const],
]);

describe('applyOverrides', () => {
  it('gives changed categories their platforms, and leaves the rest', () => {
    const applied = applyOverrides(capabilities.categories, new Map([[2000, ['wii'] as const]]));
    expect(applied[0]).toEqual({
      id: 2000,
      name: 'Movies',
      mediaTypes: ['film', 'game'],
      platforms: ['wii'],
    });
    expect(applied.slice(1)).toEqual(capabilities.categories.slice(1));
  });
});

describe('gameCategories', () => {
  it('lists game categories with their own and changed platforms', () => {
    expect(gameCategories(capabilities, changed)).toEqual([
      {
        id: 1000,
        name: 'Console',
        defaultPlatforms: ['switch', 'ps4'],
        platforms: [],
        changed: true,
      },
      {
        id: 1090,
        name: 'Console/Other',
        defaultPlatforms: ['snes'],
        platforms: ['switch', 'snes'],
        changed: true,
      },
      {
        id: 4050,
        name: 'PC/Games',
        defaultPlatforms: ['windows'],
        platforms: ['windows'],
        changed: false,
      },
    ]);
  });
});

describe('withPlatformCategories', () => {
  const setUp = (overrides?: typeof changed) => {
    const inner = new FakeIndexerProvider({ capabilities });
    return { inner, provider: withPlatformCategories(inner, () => overrides) };
  };

  it('searches the categories the settings map to the platform', async () => {
    const { inner, provider } = setUp(changed);
    await provider.search({
      mediaType: 'game',
      kind: 'text',
      text: 'Starfall',
      platform: 'switch',
    });
    expect(inner.calls.at(-1)).toEqual({
      method: 'search',
      args: [
        {
          mediaType: 'game',
          kind: 'text',
          text: 'Starfall',
          platform: 'switch',
          categories: [1090],
        },
      ],
    });
  });

  it('asks nothing when no category holds the platform any more', async () => {
    const { inner, provider } = setUp(changed);
    expect(
      await provider.search({ mediaType: 'game', kind: 'text', text: 'S', platform: 'ps4' }),
    ).toEqual([]);
    expect(inner.calls.some(({ method }) => method === 'search')).toBe(false);
  });

  it('shows the changed platforms in its capabilities', async () => {
    const { provider } = setUp(changed);
    const { categories } = await provider.getCapabilities();
    expect(categories.find(({ id }) => id === 1090)?.platforms).toEqual(['switch', 'snes']);
  });

  it('leaves other searches and unchanged indexers alone', async () => {
    const { inner, provider } = setUp(changed);
    await provider.search({ mediaType: 'film', kind: 'film', title: 'Heat' });
    expect(inner.calls.at(-1)?.args).toEqual([{ mediaType: 'film', kind: 'film', title: 'Heat' }]);
    const plain = setUp(undefined);
    await plain.provider.search({ mediaType: 'game', kind: 'text', text: 'S', platform: 'ps4' });
    expect(plain.inner.calls.at(-1)?.args).toEqual([
      { mediaType: 'game', kind: 'text', text: 'S', platform: 'ps4' },
    ]);
    expect(plain.provider.indexerId).toBe(plain.inner.indexerId);
  });
});
