import type { Title } from '@arrhub/contracts';
import { seriesReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { findReleaseEpisodes, matchSeriesRelease } from './match.js';
import { episode, seriesItem } from './testing/series.js';

const episodes = [
  episode(1, 1, { airDate: '2024-01-15' }),
  episode(1, 2, { airDate: '2024-01-16' }),
  episode(1, 3),
  episode(2, 1, { absoluteNumber: 4 }),
  episode(2, 2, { absoluteNumber: 5 }),
];
const show = { title: 'The Office', year: 2005, alternativeTitles: ['The Office (US)'] };

const match = (name: string, title: Partial<Title> & Pick<Title, 'title'> = show) =>
  matchSeriesRelease(seriesReleaseParser.parse(name), seriesItem(title, episodes));
const numbers = (name: string, title?: Partial<Title> & Pick<Title, 'title'>) => {
  const result = match(name, title);
  return result.matches
    ? result.episodes.map((e) => `${String(e.seasonNumber)}x${String(e.episodeNumber)}`)
    : result.reason;
};

describe('matches', () => {
  it('one episode', () => {
    expect(numbers('The.Office.S01E02.720p.HDTV.x264-GRP')).toEqual(['1x2']);
  });

  it('a multi-episode file, each episode', () => {
    expect(numbers('The.Office.S01E01E02.720p.HDTV.x264-GRP')).toEqual(['1x1', '1x2']);
    expect(numbers('The.Office.S01E01-E03.720p.HDTV.x264-GRP')).toEqual(['1x1', '1x2', '1x3']);
  });

  it('a season pack, every episode of the season', () => {
    expect(numbers('The.Office.S02.1080p.BluRay.x264-GRP')).toEqual(['2x1', '2x2']);
  });

  it('a multi-season pack', () => {
    expect(numbers('The.Office.S01-S02.1080p.BluRay.x264-GRP')).toHaveLength(5);
  });

  it('by air date', () => {
    expect(numbers('The.Office.2024.01.16.720p.WEB.h264-GRP')).toEqual(['1x2']);
  });

  it('an alternative title, and the year', () => {
    expect(numbers('The.Office.US.S01E01.720p.HDTV-GRP')).toEqual(['1x1']);
    expect(numbers('The.Office.2005.S01E01.720p.HDTV-GRP')).toEqual(['1x1']);
  });

  it('a title without its punctuation', () => {
    expect(numbers('Greys.Anatomy.S01E01.720p.HDTV-GRP', { title: "Grey's Anatomy" })).toEqual([
      '1x1',
    ]);
  });
});

describe('does not match', () => {
  it.each([
    ['Parks.and.Recreation.S01E01.720p.HDTV-GRP', 'a different title: Parks and Recreation'],
    ['The.Office.1995.S01E01.720p.HDTV-GRP', 'a different year: 1995'],
    ['The.Office.S01E09.720p.HDTV-GRP', 'S01E09 is not known'],
    ['The.Office.S01E03E04.720p.HDTV-GRP', 'S01E04 is not known'],
    ['The.Office.S05.1080p.BluRay-GRP', 'season 5 has no known episodes'],
    ['The.Office.2024.02.01.720p.WEB-GRP', 'no episode aired on 2024-02-01'],
    ['The Office Complete Series 1080p BluRay', 'no season or episode in the release name'],
    ['S01E01.720p.HDTV', 'no title in the release name'],
  ])('%s: %s', (name, reason) => {
    expect(match(name)).toEqual({ matches: false, reason });
  });
});

describe('findReleaseEpisodes', () => {
  it('finds absolute numbers, for anime', () => {
    const release = { seasons: [], episodes: [], absoluteEpisodes: [4, 5] };
    expect(findReleaseEpisodes(release, episodes)).toMatchObject({
      found: true,
      episodes: [
        { seasonNumber: 2, episodeNumber: 1 },
        { seasonNumber: 2, episodeNumber: 2 },
      ],
    });
    expect(findReleaseEpisodes({ ...release, absoluteEpisodes: [6] }, episodes)).toEqual({
      found: false,
      reason: 'episode 6 is not known',
    });
  });
});
