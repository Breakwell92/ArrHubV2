import type { MetadataProvider } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import {
  gameFolderOfFiles,
  gamePlaceholder,
  lookUpGame,
  newGame,
  platformOfFile,
  platformsOnOffer,
  withGameDetails,
  withoutGameDetails,
} from './library.js';
import { gameItem } from './testing/game.js';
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
  it('stores the IGDB id and what the person chose, and nothing IGDB says', async () => {
    const found = await lookUpGame(fakeIgdb(), { igdb: '1942' });
    if (!found) throw new Error('not found');
    const game = newGame(found, { monitored: false, rootFolder: '/srv/games' });
    expect(game).toEqual({
      mediaType: 'game',
      title: 'IGDB game 1942',
      externalIds: { igdb: '1942' },
      alternativeTitles: [],
      monitored: false,
      waitForMatch: false,
      rootFolder: '/srv/games',
    });
    expect(JSON.stringify(game)).not.toMatch(/Starfall|Made up|2019/);
  });
});

describe('withGameDetails and withoutGameDetails', () => {
  it("fills in IGDB's name, year and summary, and takes them out again", async () => {
    const found = await lookUpGame(fakeIgdb(), { igdb: '1942' });
    if (!found) throw new Error('not found');
    const { title: stored } = gameItem({ title: gamePlaceholder('1942') });
    const shown = withGameDetails(stored, found);
    expect(shown).toMatchObject({
      id: stored.id,
      title: 'The Starfall Odyssey',
      sortTitle: 'Starfall Odyssey',
      year: 2019,
      overview: 'Made up.',
      alternativeTitles: ['Starfall Odyssey'],
      monitored: true,
    });
    expect(withoutGameDetails(shown)).toEqual(stored);
  });
});

describe('gameFolderOfFiles', () => {
  it('is the folder after the platform folder, from the first file in one', () => {
    expect(
      gameFolderOfFiles([
        '/srv/games/loose.iso',
        '/srv/games/Nintendo Switch/Starfall Odyssey (2019)/x/y.nsp',
      ]),
    ).toBe('Starfall Odyssey (2019)');
    expect(gameFolderOfFiles(['C:\\Games\\PlayStation 4\\Starfall\\a.pkg'])).toBe('Starfall');
    expect(gameFolderOfFiles(['/srv/games/Nintendo Switch/a.nsp'])).toBeUndefined();
    expect(gameFolderOfFiles([])).toBeUndefined();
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
