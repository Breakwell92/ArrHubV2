import { describe, expect, it } from 'vitest';
import { AnimeMapping } from '../mapping/mapping.js';
import type { MappedAnime } from '../mapping/mapping.js';
import { fixtureMapping } from '../testing/mapping.js';
import { courOf, isLaterEntry } from './cours.js';

const mapping = fixtureMapping();
const place = (anilist: string) => {
  const mapped = mapping.forAniList(anilist);
  if (!mapped) throw new Error(`no mapping for ${anilist}`);
  return { later: isLaterEntry(mapping, mapped), cour: courOf(mapping, mapped) };
};

describe('isLaterEntry and courOf', () => {
  it("places Attack on Titan's split seasons", () => {
    expect(place('16498')).toEqual({
      later: false,
      cour: { cour: 1, cours: 1, onlyCourWithNumber: false },
    });
    expect(place('99147')).toMatchObject({ later: true, cour: { cour: 1, cours: 2 } });
    expect(place('104578')).toEqual({
      later: true,
      cour: { cour: 2, cours: 2, onlyCourWithNumber: false },
    });
    expect(place('131681')).toMatchObject({ later: true, cour: { cour: 2, cours: 3 } });
  });

  it('puts a run TVDB numbers absolutely before the seasons after it', () => {
    expect(place('269')).toEqual({ later: false, cour: undefined });
    expect(place('116674')).toMatchObject({ later: true, cour: { cour: 1, cours: 4 } });
    expect(place('185874')).toEqual({
      later: true,
      cour: { cour: 4, cours: 4, onlyCourWithNumber: true },
    });
  });

  it('leaves out specials, and counts an AniDB entry once', () => {
    const entry = (
      anilistId: number,
      anidbId: number,
      season: number,
      offset = 0,
    ): MappedAnime => ({
      anilistId,
      anidbId,
      tvdbId: 1,
      defaultSeason: season,
      episodeOffset: offset,
      mappings: [],
    });
    const small = new AnimeMapping([
      entry(1, 10, 1),
      entry(2, 11, 0),
      entry(3, 12, 1, 12),
      entry(4, 12, 1, 12),
    ]);
    const second = small.forAniList(4);
    if (!second) throw new Error('no entry');
    expect(courOf(small, second)).toEqual({ cour: 2, cours: 2, onlyCourWithNumber: true });
    const special = small.forAniList(2);
    if (!special) throw new Error('no entry');
    expect(isLaterEntry(small, special)).toBe(false);
  });
});
