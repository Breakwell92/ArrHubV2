import type { MetadataProvider } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { lookUpGame, newGame, platformOfFile, platformsOnOffer } from './library.js';
import { fakeIgdb } from './testing/igdb.js';

describe('lookUpGame', () => {
  it('finds a game by its IGDB id', async () => {
    const igdb = fakeIgdb();
    expect((await lookUpGame(igdb, { igdb: '1942' }))?.title).toBe('The Starfall Odyssey');
    expect(await lookUpGame(igdb, { igdb: '7' })).toBeUndefined();
    expect(await lookUpGame(igdb, { tmdb: '7' })).toBeUndefined();
    expect(igdb.calls.map(({ method }) => method)).toEqual(['get', 'get']);
  });
});

describe('platformsOnOffer', () => {
  it("gives ArrHub's platforms once each, without other", async () => {
    expect(await platformsOnOffer(fakeIgdb(), { igdb: '1942' })).toEqual(['switch', 'ps4']);
  });

  it('is empty for a provider that has no platforms', async () => {
    const plain: MetadataProvider = {
      id: 'igdb',
      search: () => Promise.resolve([]),
      get: () => Promise.resolve(undefined),
      getChildren: () => Promise.resolve(undefined),
      discover: () => Promise.resolve([]),
    };
    expect(await platformsOnOffer(plain, { igdb: '1942' })).toEqual([]);
  });
});

describe('newGame', () => {
  it('keeps what the provider says and what the person chose', async () => {
    const found = await lookUpGame(fakeIgdb(), { igdb: '1942' });
    if (!found) throw new Error('not found');
    expect(newGame(found, { monitored: false, rootFolder: '/srv/games' })).toEqual({
      mediaType: 'game',
      title: 'The Starfall Odyssey',
      sortTitle: 'Starfall Odyssey',
      year: 2019,
      overview: 'Made up.',
      externalIds: { igdb: '1942' },
      alternativeTitles: ['Starfall Odyssey'],
      monitored: false,
      waitForMatch: false,
      rootFolder: '/srv/games',
    });
  });
});

describe('platformOfFile', () => {
  it("is the release's platform, or else its platform folder", () => {
    expect(platformOfFile('/srv/games/Wii U/x/y.wua', 'switch')).toBe('switch');
    expect(platformOfFile('/srv/games/Wii U/x/y.wua', undefined)).toBe('wii_u');
    expect(platformOfFile('C:\\Games\\PlayStation 2\\x\\y.iso', undefined)).toBe('ps2');
    expect(platformOfFile('/srv/games/x/y.iso', undefined)).toBeUndefined();
  });
});
