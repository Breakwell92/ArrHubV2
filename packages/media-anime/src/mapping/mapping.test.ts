import { describe, expect, it } from 'vitest';
import { fixtureMapping } from '../testing/mapping.js';
import { AnimeMapping, fromAbsolute, fromTvdb, placeEpisodes, toTvdb } from './mapping.js';
import type { MappedAnime } from './mapping.js';

const mapping = fixtureMapping();
const anime = (anilistId: number): MappedAnime => {
  const found = mapping.forAniList(anilistId);
  if (!found) throw new Error(`no mapping for ${String(anilistId)}`);
  return found;
};
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

// AniList ids of the fixture's entries.
const aotS3Part2 = anime(104578);
const bleach = anime(269);
const thousandYearBloodWarCour4 = anime(185874);
const onePiece = anime(21);
const bismarck = anime(2361);
const galaxyAngelZ = anime(652);
const jungleTaitei = anime(20381);

describe('AnimeMapping', () => {
  it('joins AniList to Anime-Lists through AniDB', () => {
    expect(mapping.size).toBe(28);
    expect(aotS3Part2).toEqual({
      anilistId: 104578,
      anidbId: 14444,
      tvdbId: 267440,
      defaultSeason: 3,
      episodeOffset: 12,
      mappings: [],
    });
    expect(mapping.forAniList('104578')).toBe(aotS3Part2);
  });

  it("uses Fribb's season and offset for an entry Anime-Lists lacks", () => {
    // Re:Zero's third season is left out of the fixture's Anime-Lists subset.
    expect(mapping.forAniList(163134)).toEqual({
      anilistId: 163134,
      anidbId: 17947,
      tvdbId: 305089,
      defaultSeason: 3,
      episodeOffset: 0,
      mappings: [],
    });
  });

  it('has nothing for an entry neither list places, or an id that is not one', () => {
    expect(mapping.forAniList(999999999)).toBeUndefined();
    expect(mapping.forAniList(undefined)).toBeUndefined();
    expect(mapping.forAniList('abc')).toBeUndefined();
    expect(AnimeMapping.join([], [{ anilistId: 1, anidbId: 2, tvdbId: 3 }]).size).toBe(0);
  });

  it('round-trips through its entries, as the cache file keeps them', () => {
    const copy = new AnimeMapping(JSON.parse(JSON.stringify(mapping.entries())) as MappedAnime[]);
    expect(copy.size).toBe(mapping.size);
    expect(toTvdb(copy.forAniList(652) as MappedAnime, 1)).toEqual(toTvdb(galaxyAngelZ, 1));
  });
});

describe('toTvdb and fromTvdb', () => {
  it('places a split cour after the cour before it, and back', () => {
    expect(toTvdb(aotS3Part2, 1)).toEqual([{ seasonNumber: 3, episodeNumber: 13 }]);
    expect(toTvdb(aotS3Part2, 10)).toEqual([{ seasonNumber: 3, episodeNumber: 22 }]);
    expect(fromTvdb(aotS3Part2, 3, 13)).toBe(1);
    expect(fromTvdb(aotS3Part2, 3, 22)).toBe(10);
    // Episode 12 of season 3 is the first part's.
    expect(fromTvdb(aotS3Part2, 3, 12)).toBeUndefined();
    expect(fromTvdb(aotS3Part2, 2, 13)).toBeUndefined();
    expect(toTvdb(thousandYearBloodWarCour4, 10)).toEqual([
      { seasonNumber: 17, episodeNumber: 50 },
    ]);
  });

  it('places an entry spanning several TVDB seasons by its ranges, and back', () => {
    expect(toTvdb(bleach, 1)).toEqual([{ seasonNumber: 1, episodeNumber: 1 }]);
    expect(toTvdb(bleach, 21)).toEqual([{ seasonNumber: 2, episodeNumber: 1 }]);
    expect(toTvdb(bleach, 366)).toEqual([{ seasonNumber: 16, episodeNumber: 24 }]);
    expect(fromTvdb(bleach, 16, 24)).toBe(366);
    expect(fromTvdb(bleach, 2, 1)).toBe(21);
    expect(toTvdb(onePiece, 1164)).toEqual([{ seasonNumber: 23, episodeNumber: 9 }]);
    expect(toTvdb(onePiece, 1155)).toEqual([{ seasonNumber: 22, episodeNumber: 70 }]);
    expect(fromTvdb(onePiece, 23, 9)).toBe(1164);
    for (const episode of range(1, 1200)) {
      const [at] = toTvdb(onePiece, episode);
      expect(
        at && 'seasonNumber' in at && fromTvdb(onePiece, at.seasonNumber, at.episodeNumber),
      ).toBe(episode);
    }
  });

  it('gives an absolute number past the ranges of an entry in absolute order', () => {
    expect(toTvdb(bleach, 367)).toEqual([{ absoluteNumber: 367 }]);
    expect(toTvdb(bismarck, 1)).toEqual([{ absoluteNumber: 1 }]);
  });

  it('follows single episodes listed out of order, an episode TVDB splits, and one it lacks', () => {
    expect(toTvdb(bismarck, 3)).toEqual([{ seasonNumber: 1, episodeNumber: 7 }]);
    expect(toTvdb(bismarck, 18)).toEqual([{ seasonNumber: 2, episodeNumber: 1 }]);
    expect(toTvdb(bismarck, 20)).toEqual([]);
    expect(fromTvdb(bismarck, 1, 7)).toBe(3);
    expect(fromTvdb(bismarck, 2, 1)).toBe(18);
    expect(toTvdb(galaxyAngelZ, 1)).toEqual([
      { seasonNumber: 2, episodeNumber: 1 },
      { seasonNumber: 2, episodeNumber: 2 },
    ]);
    expect(fromTvdb(galaxyAngelZ, 2, 2)).toBe(1);
    expect(fromTvdb(galaxyAngelZ, 2, 10)).toBe(5);
  });

  it('puts an entry of specials in season 0, and drops a number the offset takes below 1', () => {
    expect(toTvdb(jungleTaitei, 1)).toEqual([]);
    expect(toTvdb(jungleTaitei, 2)).toEqual([{ seasonNumber: 0, episodeNumber: 1 }]);
    expect(fromTvdb(jungleTaitei, 0, 1)).toBe(2);
  });
});

describe('placeEpisodes and fromAbsolute', () => {
  it('numbers a split cour absolutely after the episodes before it, both ways', () => {
    const placed = placeEpisodes(aotS3Part2, range(1, 10), 49);
    expect(placed.get(1)).toEqual({ seasonNumber: 3, episodeNumber: 13, absoluteNumber: 50 });
    expect(placed.get(10)).toEqual({ seasonNumber: 3, episodeNumber: 22, absoluteNumber: 59 });
    // Absolute 50 is TVDB's S03E13, and S03E13 is absolute 50.
    const episode = fromAbsolute(aotS3Part2, 50, 49);
    expect(episode).toBe(1);
    expect(toTvdb(aotS3Part2, episode ?? 0)).toEqual([{ seasonNumber: 3, episodeNumber: 13 }]);
    expect(placed.get(fromTvdb(aotS3Part2, 3, 13) ?? 0)?.absoluteNumber).toBe(50);
    expect(fromAbsolute(aotS3Part2, 49, 49)).toBeUndefined();
  });

  it('numbers an entry in absolute order by its own numbers, whatever the offset given', () => {
    const placed = placeEpisodes(onePiece, [1, 1164], 999);
    expect(placed.get(1)).toEqual({ seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1 });
    expect(placed.get(1164)).toEqual({ seasonNumber: 23, episodeNumber: 9, absoluteNumber: 1164 });
    expect(fromAbsolute(onePiece, 1164, 999)).toBe(1164);
    expect(placeEpisodes(bleach, [367], 0).get(367)).toEqual({
      seasonNumber: 1,
      episodeNumber: 367,
      absoluteNumber: 367,
    });
  });

  it('keeps an episode TVDB lacks at its own number, unless that place is taken', () => {
    const placed = placeEpisodes(bismarck, range(1, 42), 0);
    // Episode 7 is S01E20, so episode 20, which TVDB lacks, has nowhere to go.
    expect(placed.get(7)).toMatchObject({ seasonNumber: 1, episodeNumber: 20 });
    expect(placed.has(20)).toBe(false);
    // Nothing else is S01E01.
    expect(placed.get(1)).toEqual({ seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1 });
    expect(placed.get(18)).toEqual({ seasonNumber: 2, episodeNumber: 1, absoluteNumber: 18 });
    const places = [...placed.values()].map(
      (p) => `${String(p.seasonNumber)}x${String(p.episodeNumber)}`,
    );
    expect(new Set(places).size).toBe(places.length);
    expect(placeEpisodes(jungleTaitei, [1], 0).size).toBe(0);
  });
});
