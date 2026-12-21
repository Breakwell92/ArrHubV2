import type { MetadataTitle } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { describe, expect, it } from 'vitest';
import {
  animeDefaultLanguage,
  animeNumbering,
  animeStatus,
  fetchAnimeEpisodes,
  lookUpAnime,
  newAnime,
} from './library.js';
import { episode } from './testing/anime.js';
import { aniListTitle, fixtureAniList, fixtureMapping } from './testing/mapping.js';

const anime = (id: string, rest: Partial<MetadataTitle> = {}): MetadataTitle => ({
  mediaType: 'anime',
  title: `Anime ${id}`,
  externalIds: { anilist: id },
  alternativeTitles: [],
  format: 'tv',
  ...rest,
});
const prequel = (id: string) => ({
  title: `Anime ${id}`,
  externalIds: { anilist: id },
  relation: 'prequel' as const,
});

// Season 1 (12), a film between, season 2 (13), then season 3.
const first = anime('1', { episodeCount: 12 });
const film = anime('2', { format: 'movie', relations: [prequel('1')], releaseDate: '2024-05-01' });
const second = anime('3', { episodeCount: 13, relations: [prequel('2')] });
const third = anime('4', { relations: [prequel('3')] });
const children = {
  kind: 'episodes' as const,
  seasons: [{ seasonNumber: 1 }],
  episodes: [
    { seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1, airDate: '2026-01-01' },
    { seasonNumber: 1, episodeNumber: 2, absoluteNumber: 2 },
  ],
};
const metadata = new FakeMetadataProvider({
  id: 'anilist',
  entries: [first, film, second, { title: third, children }].map((entry) =>
    'children' in entry ? entry : { title: entry },
  ),
});

describe('numbering', () => {
  it('counts TV prequels as seasons before, passing films by', async () => {
    expect(await animeNumbering(metadata, third)).toEqual({ seasonNumber: 3, offset: 25 });
    expect(await animeNumbering(metadata, first)).toEqual({ seasonNumber: 1, offset: 0 });
  });

  it("uses AniList's own numbering for a film, or when a prequel's count is unknown", async () => {
    expect(await animeNumbering(metadata, film)).toEqual({ seasonNumber: 1, offset: 0 });
    const after = anime('5', { relations: [prequel('4')] });
    expect(await animeNumbering(metadata, after)).toEqual({ seasonNumber: 1, offset: 0 });
  });

  it('stops at a loop', async () => {
    const loop = new FakeMetadataProvider({
      id: 'anilist',
      entries: [{ title: anime('7', { episodeCount: 1, relations: [prequel('8')] }) }],
    });
    const eight = anime('8', { relations: [prequel('7')] });
    expect(await animeNumbering(loop, eight)).toEqual({ seasonNumber: 2, offset: 1 });
  });
});

describe('numbering with the community mapping', () => {
  const aniList = fixtureAniList();
  const mapping = fixtureMapping();
  const numbered = async (id: string, withMapping = true) => {
    const found = aniListTitle(id);
    const numbering = await animeNumbering(aniList, found, {}, withMapping ? mapping : undefined);
    const placed = await fetchAnimeEpisodes(aniList, found, numbering);
    return {
      seasons: placed?.seasons.map((season) => season.seasonNumber),
      first: placed?.episodes.at(0),
      last: placed?.episodes.at(-1),
    };
  };
  const at = (seasonNumber: number, episodeNumber: number, absoluteNumber: number) => ({
    seasonNumber,
    episodeNumber,
    absoluteNumber,
  });

  it("places a split cour in its TVDB season after the cour before, where the offset can't", async () => {
    // Attack on Titan Season 3 Part 2 is TVDB's S03E13 to S03E22, absolute 50 to 59.
    expect(await numbered('104578')).toEqual({
      seasons: [3],
      first: at(3, 13, 50),
      last: at(3, 22, 59),
    });
    // The simple offset counts each part as a season.
    expect(await numbered('104578', false)).toEqual({
      seasons: [4],
      first: at(4, 1, 50),
      last: at(4, 10, 59),
    });
    expect(await numbered('185874')).toEqual({
      seasons: [17],
      first: at(17, 41, 407),
      last: at(17, 53, 419),
    });
  });

  it('spreads an entry spanning several TVDB seasons over them, numbered by its own episodes', async () => {
    const onePiece = await numbered('21');
    expect(onePiece.seasons).toEqual(Array.from({ length: 23 }, (_, index) => index + 1));
    expect(onePiece.first).toEqual(at(1, 1, 1));
    expect(onePiece.last).toEqual(at(23, 15, 1170));
    expect((await numbered('21', false)).seasons).toEqual([1]);
  });

  it('uses the simple offset for an entry the mapping lacks', async () => {
    const found = aniListTitle('154587');
    const unmapped = new FakeMetadataProvider({ id: 'anilist' });
    expect(
      await animeNumbering(unmapped, { ...found, externalIds: { anilist: '1' } }, {}, mapping),
    ).toEqual({
      seasonNumber: 1,
      offset: 0,
    });
    expect(await numbered('182255')).toEqual({
      seasons: [2],
      first: at(2, 1, 29),
      last: at(2, 10, 38),
    });
  });
});

describe('fetchAnimeEpisodes', () => {
  it("places AniList's episodes by the numbering", async () => {
    const placed = await fetchAnimeEpisodes(metadata, third, { seasonNumber: 3, offset: 25 });
    expect(placed?.seasons).toEqual([{ seasonNumber: 3 }]);
    expect(
      placed?.episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.absoluteNumber]),
    ).toEqual([
      [3, 1, 26],
      [3, 2, 27],
    ]);
  });

  it('gives a film one episode, and nothing when AniList has none', async () => {
    const one = await fetchAnimeEpisodes(metadata, film, { seasonNumber: 1, offset: 0 });
    expect(one?.episodes).toEqual([
      { seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1, airDate: '2024-05-01' },
    ]);
    expect(
      await fetchAnimeEpisodes(metadata, first, { seasonNumber: 1, offset: 0 }),
    ).toBeUndefined();
  });
});

describe('looking up and adding', () => {
  it('finds an anime by AniList id only', async () => {
    expect(await lookUpAnime(metadata, { anilist: '3' })).toBe(second);
    expect(await lookUpAnime(metadata, {})).toBeUndefined();
  });

  it('keeps the linked TVDB id beside AniList, which wins', () => {
    const added = newAnime(
      anime('1', { title: 'The Show', originalTitle: 'ザ・ショー', year: 2026 }),
      { monitored: true, languagePreference: animeDefaultLanguage },
      { tvdb: '424536', anilist: '999', igdb: '1' },
    );
    expect(added).toMatchObject({
      mediaType: 'anime',
      title: 'The Show',
      sortTitle: 'Show',
      originalTitle: 'ザ・ショー',
      externalIds: { anilist: '1', tvdb: '424536' },
      languagePreference: 'english_preferred',
    });
    expect(added.externalIds).not.toHaveProperty('igdb');
    expect(added).not.toHaveProperty('format');
  });
});

describe('animeStatus', () => {
  const today = '2026-12-20';
  it('counts an episode with no air date as out from the start', () => {
    const undated = episode(1, 1);
    const anime = { monitored: true, releaseDate: '2020-01-01' };
    expect(animeStatus(anime, [undated], new Set([undated.id]), today)).toBe('downloaded');
    expect(animeStatus(anime, [undated], new Set(), today)).toBe('wanted');
    expect(animeStatus({ monitored: true, year: 2030 }, [undated], new Set(), today)).toBe(
      'wanted',
    );
  });
});
