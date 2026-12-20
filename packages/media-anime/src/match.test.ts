import type { ReleaseMatch } from '@arrhub/contracts';
import { animeReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { animeNumbers, matchAnimeRelease, selectAnimeFiles } from './match.js';
import { animeItem, episode, episodes } from './testing/anime.js';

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
