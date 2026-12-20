import { describe, expect, it } from 'vitest';
import { openMemoryDatabase } from './database.js';
import type { Database } from './database.js';
import { seedDatabase } from './seed.js';

const contents = (database: Database) => ({
  profiles: database.qualityProfiles.list(),
  titles: database.titles.list().map((title) => ({
    ...title,
    seasons: database.seasons.listByTitle(title.id),
    episodes: database.episodes.listByTitle(title.id),
  })),
});

describe('seedDatabase', () => {
  it('adds films, series and anime', () => {
    const database = openMemoryDatabase();
    seedDatabase(database);
    const names = (mediaType: 'film' | 'series' | 'anime') =>
      database.titles.list({ mediaType }).map((title) => title.title);
    expect(names('film')).toEqual(['Amélie', 'The Matrix', 'Spirited Away']);
    expect(names('series')).toEqual(['Breaking Bad', 'Dark']);
    expect(names('anime')).toEqual(['Cowboy Bebop', "Frieren: Beyond Journey's End"]);
    for (const title of [
      ...database.titles.list({ mediaType: 'series' }),
      ...database.titles.list({ mediaType: 'anime' }),
    ]) {
      const [season] = database.seasons.listByTitle(title.id);
      const episodes = database.episodes.listByTitle(title.id);
      expect(episodes).toHaveLength(3);
      expect(new Set(episodes.map((episode) => episode.seasonId))).toEqual(new Set([season?.id]));
    }
  });

  it('gives the same rows every time, however often it runs', () => {
    const once = openMemoryDatabase();
    seedDatabase(once);
    const twice = openMemoryDatabase();
    seedDatabase(twice);
    seedDatabase(twice);
    expect(contents(twice)).toEqual(contents(once));
  });

  it('leaves the changes made since alone, and adds back what was deleted', () => {
    const database = openMemoryDatabase();
    seedDatabase(database);
    const [amelie, matrix] = database.titles.list({ mediaType: 'film' });
    if (!amelie || !matrix) throw new Error('not seeded');
    database.titles.update(amelie.id, { monitored: true });
    database.titles.delete(matrix.id);
    seedDatabase(database);
    expect(database.titles.get(amelie.id)?.monitored).toBe(true);
    expect(database.titles.get(matrix.id)).toEqual(matrix);
  });
});
