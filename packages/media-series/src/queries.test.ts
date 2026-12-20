import { describe, expect, it } from 'vitest';
import { buildSeriesQueries } from './queries.js';
import { episode, seriesItem } from './testing/series.js';

const item = seriesItem(
  {
    title: 'Money Heist',
    originalTitle: 'La casa de papel',
    alternativeTitles: ['Money Heist', 'La Casa De Papel', 'Haus des Geldes', 'A', 'B', 'C'],
    externalIds: { tmdb: '71446', tvdb: '327417', imdb: 'tt6468322' },
  },
  [
    episode(0, 1, { monitored: false }),
    episode(1, 1, { absoluteNumber: 1 }),
    episode(2, 1, { monitored: false }),
    episode(3, 1),
  ],
);
const ids = { externalIds: { tvdb: '327417', imdb: 'tt6468322', tmdb: '71446' } };

describe('buildSeriesQueries', () => {
  it('searches one episode by ids first, then by other names', () => {
    expect(buildSeriesQueries(item, { kind: 'episode', episode: episode(1, 1) })).toEqual([
      { mediaType: 'series', kind: 'episode', title: 'Money Heist', season: 1, episode: 1, ...ids },
      { mediaType: 'series', kind: 'episode', title: 'La casa de papel', season: 1, episode: 1 },
      { mediaType: 'series', kind: 'episode', title: 'Haus des Geldes', season: 1, episode: 1 },
      { mediaType: 'series', kind: 'episode', title: 'A', season: 1, episode: 1 },
    ]);
  });

  it('searches a season pack without an episode', () => {
    expect(buildSeriesQueries(item, { kind: 'season', seasonNumber: 2 })[0]).toEqual({
      mediaType: 'series',
      kind: 'episode',
      title: 'Money Heist',
      season: 2,
      ...ids,
    });
  });

  it('searches a whole series season by season, for seasons with a monitored episode', () => {
    const queries = buildSeriesQueries(item, { kind: 'title' });
    expect(
      queries
        .filter((query) => 'externalIds' in query)
        .map((query) => 'season' in query && query.season),
    ).toEqual([1, 3]);
    expect(buildSeriesQueries(seriesItem({ title: 'New' }), { kind: 'title' })).toEqual([]);
  });

  it('adds absolute number searches, and a media type, for anime', () => {
    const queries = buildSeriesQueries(
      item,
      { kind: 'episode', episode: episode(1, 1, { absoluteNumber: 7 }) },
      { mediaType: 'anime', absolute: true },
    );
    expect(queries.every((query) => query.mediaType === 'anime')).toBe(true);
    expect(queries.at(-4)).toEqual({ mediaType: 'anime', kind: 'text', text: 'Money Heist 07' });
  });
});
