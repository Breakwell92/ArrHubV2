import type { LibraryItem, ReleaseMatch } from '@arrhub/contracts';
import { animeReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { animeNumbers, matchAnimeRelease, selectAnimeFiles } from './match.js';
import { animeItem, episode, episodes } from './testing/anime.js';
import type { AnimeMapping } from './mapping/mapping.js';
import { fixtureMapping, libraryAnime } from './testing/mapping.js';

const frieren = animeItem(
  {
    title: 'Frieren: Beyond Journey’s End',
    originalTitle: '葬送のフリーレン',
    alternativeTitles: ['Sousou no Frieren'],
    year: 2023,
  },
  episodes(28),
);
// The sequel entry, numbered after the 28 episodes before it.
const sequel = animeItem(
  {
    title: 'Frieren: Beyond Journey’s End Season 2',
    alternativeTitles: ['Sousou no Frieren 2nd Season'],
    year: 2026,
  },
  episodes(10, 2, 28),
);

const held = (match: ReleaseMatch) =>
  match.matches ? match.episodes.map((e) => [e.seasonNumber, e.episodeNumber]) : match.reason;
const match = (name: string, item = frieren) =>
  held(matchAnimeRelease(animeReleaseParser.parse(name), item));

describe('matchAnimeRelease', () => {
  it('matches an episode by absolute number, by any AniList title', () => {
    expect(match('[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv')).toEqual([[1, 5]]);
    expect(match('Frieren.Beyond.Journeys.End.S01E05.1080p.WEB.H264-GRP')).toEqual([[1, 5]]);
  });

  it('matches batches: a range, a season and a complete release', () => {
    expect(match('[Group] Sousou no Frieren - 01-28 [Batch] [1080p]')).toHaveLength(28);
    expect(match('[Judas] Sousou no Frieren (Season 1) [1080p][Batch]')).toHaveLength(28);
    expect(match('[Group] Sousou no Frieren [BD 1080p] (Complete)')).toHaveLength(28);
  });

  it('turns down another title, an unknown episode and a sequel season', () => {
    expect(match('[SubsPlease] Dandadan - 05 (1080p)')).toBe('a different title: Dandadan');
    expect(match('[SubsPlease] Sousou no Frieren - 29 (1080p)')).toBe('episode 29 is not known');
    expect(match('[Erai-raws] Sousou no Frieren 2nd Season - 05 [1080p]')).toBe(
      'season 2 has no known episodes',
    );
  });

  it('places a sequel by the offset, by absolute or season number', () => {
    expect(match('[Erai-raws] Sousou no Frieren 2nd Season - 05 [1080p]', sequel)).toEqual([
      [2, 5],
    ]);
    expect(match('[Group] Sousou no Frieren S2 - 33 [1080p]', sequel)).toEqual([[2, 5]]);
    expect(match('Frieren.Beyond.Journeys.End.S02E05.1080p.WEB.H264-GRP', sequel)).toEqual([
      [2, 5],
    ]);
    expect(match('[Group] Sousou no Frieren 2nd Season - 01-10 [Batch]', sequel)).toHaveLength(10);
  });

  it('matches a film by name alone, and turns a film down for a series', () => {
    const film = animeItem({ title: 'Your Name.', alternativeTitles: ['Kimi no Na wa.'] }, [
      episode(1, 1),
    ]);
    expect(match('[Group] Kimi no Na wa. (BD 1080p)', film)).toEqual([[1, 1]]);
    expect(match('[Group] Sousou no Frieren Movie (1080p)')).toBe('a film, not an episode');
  });
});

describe('animeNumbers', () => {
  const numbers = (name: string, item = frieren) => {
    const { seasons, episodes, absoluteEpisodes } = animeNumbers(
      animeReleaseParser.parse(name),
      item.episodes,
    );
    return { seasons, episodes, absoluteEpisodes };
  };

  it('reads an unknown absolute number within the only season', () => {
    const relative = animeItem({ title: 'Show' }, episodes(12, 2, 28));
    expect(numbers('[Group] Show - 05 [1080p]', relative)).toEqual({
      seasons: [2],
      episodes: [5],
      absoluteEpisodes: [],
    });
    expect(numbers('[Group] Show - 30 [1080p]', relative)).toEqual({
      seasons: [],
      episodes: [],
      absoluteEpisodes: [30],
    });
  });
});

describe('selectAnimeFiles', () => {
  it('picks each episode of a batch by its anime name, leaving out extras', () => {
    const files = [
      { path: 'Batch/[Group] Sousou no Frieren - 01 [1080p].mkv', sizeBytes: 2 },
      { path: 'Batch/[Group] Sousou no Frieren - 02 [1080p].mkv', sizeBytes: 2 },
      { path: 'Batch/Extras/[Group] Sousou no Frieren - NCOP [1080p].mkv', sizeBytes: 1 },
    ];
    expect(
      selectAnimeFiles(files, frieren).map(({ file, episodes: held }) => [
        file.path,
        held.map((e) => e.episodeNumber),
      ]),
    ).toEqual([
      ['Batch/[Group] Sousou no Frieren - 01 [1080p].mkv', [1]],
      ['Batch/[Group] Sousou no Frieren - 02 [1080p].mkv', [2]],
    ]);
  });

  it('reads a sequel file by its number within the season', () => {
    const files = [
      { path: '[Erai-raws] Sousou no Frieren 2nd Season - 05 [1080p].mkv', sizeBytes: 1 },
    ];
    expect(selectAnimeFiles(files, sequel)[0]?.episodes.map((e) => e.absoluteNumber)).toEqual([33]);
  });
});

describe('reading releases with the community mapping', () => {
  const mapping = fixtureMapping();
  // Attack on Titan Season 3 Part 2: TVDB's S03E13 to S03E22, absolute 50 to 59.
  const partTitles = {
    title: 'Shingeki no Kyojin Season 3 Part 2',
    alternativeTitles: ['Shingeki no Kyojin', 'Shingeki no Kyojin S3'],
  };
  // Bleach: Thousand-Year Blood War's fourth cour: S17E41 to S17E53, absolute 407 to 419.
  const courTitles = { title: 'Bleach Kashin-tan' };
  const matched = (name: string, item: LibraryItem, given: AnimeMapping | null = mapping) =>
    held(matchAnimeRelease(animeReleaseParser.parse(name), item, given ?? undefined));

  it('reads a split cour numbered on from the cour before, or absolutely', async () => {
    const part = await libraryAnime('104578', mapping, partTitles);
    expect(matched('[SubsPlease] Shingeki no Kyojin S3 - 13 (1080p)', part)).toEqual([[3, 13]]);
    expect(matched('[Group] Shingeki no Kyojin S3 - 50 (1080p)', part)).toEqual([[3, 13]]);
    expect(matched('Shingeki.no.Kyojin.S03E22.1080p.WEB.H264-GRP', part)).toEqual([[3, 22]]);
  });

  it("reads a split cour numbered from 1 by the part's own numbers", async () => {
    const part = await libraryAnime('104578', mapping, partTitles);
    expect(matched('[Group] Shingeki no Kyojin S3 - 01 (1080p)', part)).toEqual([[3, 13]]);
    expect(matched('[Group] Shingeki no Kyojin S3 - 01-10 [Batch]', part)).toHaveLength(10);
    const cour = await libraryAnime('185874', mapping, courTitles);
    expect(matched('[Group] Bleach Kashin-tan - 10 [1080p]', cour)).toEqual([[17, 50]]);
    expect(matched('[Group] Bleach Kashin-tan - 45 [1080p]', cour)).toEqual([[17, 45]]);
    expect(matched('[Group] Bleach Kashin-tan - 54 [1080p]', cour)).toBe('episode 54 is not known');
    // Without the mapping, the part's own numbers aren't read.
    expect(matched('[Group] Bleach Kashin-tan - 10 [1080p]', cour, null)).toBe(
      'episode 10 is not known',
    );
  });

  it('falls back to the simple offset with no mapping yet, which misplaces a split cour', async () => {
    const part = await libraryAnime('104578', undefined, partTitles);
    expect(matched('[Group] Shingeki no Kyojin S3 - 01 (1080p)', part, null)).toBe(
      'season 3 has no known episodes',
    );
    expect(matched('[Group] Shingeki no Kyojin - 50 (1080p)', part, null)).toEqual([[4, 1]]);
  });

  it('turns down a season the mapping places elsewhere', async () => {
    const cour = await libraryAnime('185874', mapping, courTitles);
    expect(matched('[Group] Bleach Kashin-tan S2 - 10 [1080p]', cour)).toBe(
      'season 2 has no known episodes',
    );
  });

  it("picks a batch's files by the part's own numbers", async () => {
    const part = await libraryAnime('104578', mapping, partTitles);
    const files = [
      { path: 'Batch/[Group] Shingeki no Kyojin S3 - 01 [1080p].mkv', sizeBytes: 2 },
      { path: 'Batch/[Group] Shingeki no Kyojin S3 - 02 [1080p].mkv', sizeBytes: 2 },
    ];
    expect(
      selectAnimeFiles(files, part, mapping).map(({ episodes: found }) =>
        found.map((e) => [e.seasonNumber, e.episodeNumber, e.absoluteNumber]),
      ),
    ).toEqual([[[3, 13, 50]], [[3, 14, 51]]]);
    expect(selectAnimeFiles(files, part)).toEqual([]);
  });
});
