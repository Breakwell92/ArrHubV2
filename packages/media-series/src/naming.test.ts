import type { Episode, Title } from '@arrhub/contracts';
import { seriesReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import {
  buildSeasonFolder,
  buildSeriesFolder,
  buildSeriesPath,
  defaultSeriesNaming,
} from './naming.js';
import type { EpisodeFormat, SeriesNaming } from './naming.js';
import { episode, seriesItem } from './testing/series.js';

const name = (
  release: string,
  episodes: Episode[],
  title: Partial<Title> & Pick<Title, 'title'> = { title: 'Severance', year: 2022 },
  naming: Partial<SeriesNaming> = {},
  format?: EpisodeFormat,
) =>
  buildSeriesPath(
    {
      item: seriesItem(title, episodes),
      release: seriesReleaseParser.parse(release),
      file: { path: `${release}/${release}.mkv`, sizeBytes: 1 },
      episodes,
    },
    { ...defaultSeriesNaming, ...naming },
    format,
  );

const trojan = episode(2, 5, { title: "Trojan's Horse", airDate: '2025-02-14' });
const three = [
  episode(1, 1, { title: 'Pilot (1)' }),
  episode(1, 2, { title: 'Pilot (2)' }),
  episode(1, 3, { title: 'Third.' }),
];

describe("Sonarr's default format", () => {
  it('names one episode', () => {
    expect(name('Severance.S02E05.1080p.ATVP.WEB-DL.DDP5.1.H.264-NTb', [trojan])).toBe(
      "Severance/Season 2/Severance - S02E05 - Trojan's Horse WEBDL-1080p.mkv",
    );
  });

  it('names a multi-episode file with a prefixed range, without part numbers', () => {
    expect(name('Show.S01E01-E03.720p.HDTV.x264-GRP', three, { title: 'Show' })).toBe(
      'Show/Season 1/Show - S01E01-E03 - Pilot + Third HDTV-720p.mkv',
    );
  });

  it('puts specials in their own folder', () => {
    expect(
      name('Show.S00E01.720p.HDTV.x264-GRP', [episode(0, 1, { title: 'Extra' })], {
        title: 'Show',
      }),
    ).toBe('Show/Specials/Show - S00E01 - Extra HDTV-720p.mkv');
  });

  it('replaces colons and other characters Windows forbids', () => {
    expect(
      name(
        'Star.Trek.Discovery.S01E01.PROPER.720p.HDTV-GRP',
        [episode(1, 1, { title: 'Why? / How' })],
        {
          title: 'Star Trek: Discovery',
        },
      ),
    ).toBe(
      'Star Trek - Discovery/Season 1/Star Trek - Discovery - S01E01 - Why! + How HDTV-720p Proper.mkv',
    );
  });

  it('names a daily show by air date', () => {
    const show = episode(2024, 10, { title: 'Guest', airDate: '2024-01-15' });
    expect(
      name(
        'The.Daily.Show.2024.01.15.720p.WEB.h264-GRP',
        [show],
        { title: 'The Daily Show' },
        {},
        'daily',
      ),
    ).toBe('The Daily Show/Season 2024/The Daily Show - 2024-01-15 - Guest WEBDL-720p.mkv');
  });

  it('leaves the episode title out when there is none', () => {
    expect(name('Show.S01E01.720p.HDTV-GRP', [episode(1, 1)], { title: 'Show' })).toBe(
      'Show/Season 1/Show - S01E01 - HDTV-720p.mkv',
    );
  });
});

describe('multi-episode styles', () => {
  it.each([
    ['extend', 'S01E01-02-03'],
    ['duplicate', 'S01E01 - S01E02 - S01E03'],
    ['repeat', 'S01E01E02E03'],
    ['scene', 'S01E01-E02-E03'],
    ['range', 'S01E01-03'],
    ['prefixedRange', 'S01E01-E03'],
  ] as const)('%s numbers as %s', (multiEpisodeStyle, numbers) => {
    expect(
      name(
        'Show.S01E01-E03.720p.HDTV-GRP',
        three,
        { title: 'Show' },
        {
          multiEpisodeStyle,
          standard: '{Series Title} - S{season:00}E{episode:00} - {Quality Title}',
        },
      ),
    ).toBe(`Show/Season 1/Show - ${numbers} - HDTV-720p.mkv`);
  });

  it('works with 1x01 numbering', () => {
    expect(
      name(
        'Show.S01E01-E03.720p.HDTV-GRP',
        three,
        { title: 'Show' },
        {
          multiEpisodeStyle: 'repeat',
          standard: '{Series.Title}.{season}x{episode:00}',
        },
      ),
    ).toBe('Show/Season 1/Show.1x01x02x03.mkv');
  });
});

describe('anime numbering', () => {
  const anime = { anime: '{Series Title} - {absolute:000} - {Episode Title}' };
  it('uses absolute numbers when every episode has one', () => {
    const episodes = [
      episode(1, 12, { absoluteNumber: 12, title: 'One' }),
      episode(1, 13, { absoluteNumber: 13, title: 'Two' }),
    ];
    expect(name('Show - 012-013 [1080p]', episodes, { title: 'Show' }, anime, 'anime')).toBe(
      'Show/Season 1/Show - 012-013 - One + Two.mkv',
    );
  });

  it('falls back to the standard format without them', () => {
    expect(
      name('Show.S01E12.720p.HDTV-GRP', [episode(1, 12)], { title: 'Show' }, anime, 'anime'),
    ).toBe('Show/Season 1/Show - S01E12 - HDTV-720p.mkv');
  });
});

describe('series tokens and folders', () => {
  const who = { title: 'The Office', year: 2005, externalIds: { tvdb: '73244', tmdb: '2316' } };
  it.each([
    ['{Series TitleYear}', 'The Office (2005)'],
    ['{Series TitleThe}', 'Office, The'],
    ['{Series CleanTitleTheYear}', 'Office, The (2005)'],
    ['{Series.CleanTitle}', 'The.Office'],
    ['{Series TitleFirstCharacter}/{Series Title}', 'O/The Office'],
    ['{Series Title} {tvdb-{TvdbId}}', 'The Office {tvdb-73244}'],
    ['{Series Title} [tmdbid-{TmdbId}]', 'The Office [tmdbid-2316]'],
  ])('%s gives %s', (seriesFolder, expected) => {
    expect(
      buildSeriesFolder({ item: seriesItem(who) }, { ...defaultSeriesNaming, seriesFolder }),
    ).toBe(expected);
  });

  it('pads season folders when asked', () => {
    expect(
      buildSeasonFolder(3, { ...defaultSeriesNaming, seasonFolder: 'Season {season:00}' }),
    ).toBe('Season 03');
  });

  it('can leave season folders out', () => {
    expect(
      name(
        'Show.S01E01.720p.HDTV-GRP',
        [episode(1, 1)],
        { title: 'Show' },
        { seasonFolders: false },
      ),
    ).toBe('Show/Show - S01E01 - HDTV-720p.mkv');
  });
});

describe('long names', () => {
  it('shortens the episode titles so the name fits in 255 bytes', () => {
    const long = Array.from({ length: 5 }, (_, index) =>
      episode(1, index + 1, { title: `${'Très long titre '.repeat(6)}${String(index)}` }),
    );
    const path = name('Show.S01E01-E05.720p.HDTV-GRP', long, { title: 'Show' });
    const file = path.split('/').at(-1) ?? '';
    expect(new TextEncoder().encode(file).length).toBeLessThanOrEqual(255);
    expect(file).toMatch(
      /^Show - S01E01-E05 - Très long titre .* \+ \.\.\. \+ .*4 HDTV-720p\.mkv$/,
    );
  });
});
