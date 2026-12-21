import { describe, expect, it } from 'vitest';
import { mappingFixture } from '../testing/mapping.js';
import { MappingListError, parseAnimeList, parseEpisodeList } from './anime-lists.js';

const entries = parseAnimeList(mappingFixture('anime-list.xml'));
const entry = (anidbId: number) => entries.find((found) => found.anidbId === anidbId);

describe('parseAnimeList', () => {
  it('reads every entry with a TVDB series, leaving out a film', () => {
    expect(entries).toHaveLength(27);
    expect(entry(18820)).toBeUndefined();
  });

  it('reads a season and an offset, as a split cour has', () => {
    expect(entry(14444)).toEqual({
      anidbId: 14444,
      tvdbId: 267440,
      defaultSeason: 3,
      episodeOffset: 12,
      mappings: [],
    });
    expect(entry(9541)).toMatchObject({ defaultSeason: 1, episodeOffset: 0, mappings: [] });
  });

  it('reads absolute order and the ranges of an entry spanning seasons, not TMDB ones', () => {
    const onePiece = entry(69);
    expect(onePiece).toMatchObject({ tvdbId: 81797, defaultSeason: 'absolute', episodeOffset: 0 });
    expect(onePiece?.mappings).toHaveLength(23);
    expect(onePiece?.mappings[0]).toEqual({
      tvdbSeason: 1,
      start: 1,
      end: 8,
      offset: 0,
      episodes: {},
    });
    // The last one runs on while the show airs.
    expect(onePiece?.mappings.at(-1)).toEqual({
      tvdbSeason: 23,
      start: 1156,
      offset: -1155,
      episodes: {},
    });
  });

  it('reads lists of single episodes, an episode TVDB splits, and one it lacks', () => {
    expect(entry(162)?.mappings.map((mapping) => mapping.tvdbSeason)).toEqual([1, 2]);
    expect(entry(162)?.mappings[0]?.episodes).toMatchObject({ 2: [4], 20: [], 42: [] });
    expect(entry(259)?.mappings[0]?.episodes[1]).toEqual([1, 2]);
  });

  it('reads a negative offset and season 0', () => {
    expect(entry(1497)).toMatchObject({ defaultSeason: 0, episodeOffset: -1 });
  });

  it('leaves out specials, entries with no TVDB series, and values that are not numbers', () => {
    const xml = `<anime-list>
      <anime anidbid="1" tvdbid="OVA" defaulttvdbseason="1"><name>A</name></anime>
      <anime anidbid="2" tvdbid="" defaulttvdbseason=""><name>B</name></anime>
      <anime anidbid="3" tvdbid="10" defaulttvdbseason="x"><name>C</name></anime>
      <anime anidbid="4" tvdbid="10" defaulttvdbseason="2" episodeoffset="">
        <name>D &amp; E</name>
        <mapping-list>
          <mapping anidbseason="0" tvdbseason="0">;1-1;</mapping>
          <mapping anidbseason="1" tvdbseason="3" start="5" end="six" offset="-4"/>
        </mapping-list>
      </anime>
    </anime-list>`;
    expect(parseAnimeList(xml)).toEqual([
      {
        anidbId: 4,
        tvdbId: 10,
        defaultSeason: 2,
        episodeOffset: 0,
        mappings: [{ tvdbSeason: 3, start: 5, offset: -4, episodes: {} }],
      },
    ]);
  });

  it('refuses what is not the list, without quoting it', () => {
    expect(() => parseAnimeList('<anime-list><anime')).toThrow(MappingListError);
    expect(() => parseAnimeList('<html></html>')).toThrow('no anime-list element');
    expect(() =>
      parseAnimeList('<!DOCTYPE anime-list [<!ENTITY a "b">]><anime-list></anime-list>'),
    ).toThrow('DTD');
  });
});

describe('parseEpisodeList', () => {
  it('reads pairs, splits and none, and skips the rest', () => {
    expect(parseEpisodeList(';1-5;2-6+7;3-0;x-1;4-;')).toEqual({ 1: [5], 2: [6, 7], 3: [] });
    expect(parseEpisodeList('')).toEqual({});
  });
});
