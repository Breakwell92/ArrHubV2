import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import type { NewTitle } from './titles.js';

let database: Database;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00Z'), toFake: ['Date'] });
  database = openMemoryDatabase();
});
afterEach(() => {
  vi.useRealTimers();
});

const game: NewTitle = {
  mediaType: 'game',
  title: 'Starfall Odyssey',
  externalIds: { igdb: '1942' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
};

describe('GamePlatformRepository', () => {
  it('keeps the platforms in the order given', () => {
    const { id } = database.titles.create(game);
    expect(database.gamePlatforms.list(id)).toEqual([]);
    database.gamePlatforms.set(id, [{ platform: 'switch', monitored: true }]);
    vi.advanceTimersByTime(1000);
    expect(
      database.gamePlatforms.set(id, [
        { platform: 'ps4', monitored: false },
        { platform: 'switch', monitored: false },
      ]),
    ).toEqual([
      { platform: 'ps4', monitored: false },
      { platform: 'switch', monitored: false },
    ]);
    database.gamePlatforms.set(id, [{ platform: 'ps4', monitored: true }]);
    expect(database.gamePlatforms.list(id)).toEqual([{ platform: 'ps4', monitored: true }]);
  });

  it('goes with the game', () => {
    const { id } = database.titles.create(game);
    database.gamePlatforms.set(id, [{ platform: 'switch', monitored: true }]);
    database.titles.delete(id);
    expect(database.gamePlatforms.list(id)).toEqual([]);
  });
});

describe('GameCategoryPlatformRepository', () => {
  it("keeps an indexer's changed categories, and puts one back with null", () => {
    const indexer = database.indexers.create({
      name: 'Made-up tracker',
      kind: 'torznab',
      baseUrl: 'https://indexer.example/api',
      enabled: true,
      priority: 10,
      minSeeders: 1,
      useFlareSolverr: false,
      apiKey: '',
    });
    const { gameCategories } = database;
    gameCategories.set(indexer.id, 1000, ['switch']);
    gameCategories.set(indexer.id, 1000, ['switch', 'ps4']);
    gameCategories.set(indexer.id, 4050, []);
    expect(gameCategories.get(indexer.id)).toEqual(
      new Map([
        [1000, ['switch', 'ps4']],
        [4050, []],
      ]),
    );
    gameCategories.set(indexer.id, 4050, null);
    expect(gameCategories.all()).toEqual(
      new Map([[indexer.id, new Map([[1000, ['switch', 'ps4']]])]]),
    );
    database.indexers.delete(indexer.id);
    expect(gameCategories.all().size).toBe(0);
  });
});
