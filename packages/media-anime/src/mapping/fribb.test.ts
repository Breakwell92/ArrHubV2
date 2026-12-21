import { describe, expect, it } from 'vitest';
import { mappingFixture } from '../testing/mapping.js';
import { MappingListError } from './anime-lists.js';
import { parseFribbList } from './fribb.js';

describe('parseFribbList', () => {
  const links = parseFribbList(JSON.parse(mappingFixture('anime-list-mini.json')));

  it('links each AniList entry to its AniDB entry, leaving out one without an AniList id', () => {
    expect(links).toHaveLength(28);
    expect(links.find((link) => link.anidbId === 18820)).toBeUndefined();
  });

  it('keeps the TVDB season and offset it copies, and leaves out TMDB ones', () => {
    expect(links.find((link) => link.anilistId === 104578)).toEqual({
      anilistId: 104578,
      anidbId: 14444,
      tvdbId: 267440,
      tvdbSeason: 3,
      tvdbOffset: 12,
    });
    // Its offset is only for TMDB.
    expect(links.find((link) => link.anilistId === 182255)).toEqual({
      anilistId: 182255,
      anidbId: 18886,
      tvdbId: 424536,
      tvdbSeason: 2,
    });
    expect(links.find((link) => link.anilistId === 269)).toEqual({
      anilistId: 269,
      anidbId: 2369,
      tvdbId: 74796,
    });
  });

  it('skips entries and fields of the wrong shape', () => {
    expect(
      parseFribbList([
        null,
        'x',
        { anilist_id: '1', anidb_id: 2 },
        { anilist_id: 3, anidb_id: 0 },
        { anilist_id: 5, anidb_id: 6, tvdb_id: 'x', season: { tvdb: -1 }, episode_offset: 2 },
        { anilist_id: 7, anidb_id: 8, season: { tvdb: 1.5 }, episode_offset: { tvdb: -3 } },
      ]),
    ).toEqual([
      { anilistId: 5, anidbId: 6 },
      { anilistId: 7, anidbId: 8, tvdbOffset: -3 },
    ]);
  });

  it('refuses what is not an array', () => {
    expect(() => parseFribbList({ anime: [] })).toThrow(MappingListError);
  });
});
