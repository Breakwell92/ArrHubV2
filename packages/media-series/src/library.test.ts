import type { MetadataTitle } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { fetchSeasons, lookUpSeries, newSeries, seasonsToStore, seriesStatus } from './library.js';
import { episode } from './testing/series.js';

const severance: MetadataTitle = {
  mediaType: 'series',
  title: 'The Severance',
  year: 2022,
  externalIds: { tmdb: '95396', tvdb: '371980' },
  alternativeTitles: [],
  posterUrl: 'https://image.tmdb.org/t/p/w500/s.jpg',
};
const children = {
  kind: 'episodes' as const,
  seasons: [
    { seasonNumber: 0, name: 'Specials' },
    { seasonNumber: 1, name: 'Season 1' },
  ],
  episodes: [
    { seasonNumber: 0, episodeNumber: 1 },
    { seasonNumber: 1, episodeNumber: 1, title: 'Good News About Hell' },
    { seasonNumber: 1, episodeNumber: 2 },
    { seasonNumber: 2, episodeNumber: 1 },
  ],
};

describe('seriesStatus', () => {
  const today = '2026-12-20';
  const aired = episode(1, 1, { airDate: '2026-12-01' });
  const later = episode(1, 2, { airDate: '2027-01-01' });
  const special = episode(0, 1, { airDate: '2026-01-01', monitored: false });

  it('is downloaded when everything out has a file, leaving out unmonitored specials', () => {
    expect(
      seriesStatus({ monitored: true }, [aired, later, special], new Set([aired.id]), today),
    ).toBe('downloaded');
  });

  it('is wanted when a monitored episode is out without a file, else missing', () => {
    expect(seriesStatus({ monitored: true }, [aired], new Set(), today)).toBe('wanted');
    expect(seriesStatus({ monitored: false }, [aired], new Set(), today)).toBe('missing');
    expect(
      seriesStatus({ monitored: true }, [{ ...aired, monitored: false }], new Set(), today),
    ).toBe('missing');
  });

  it('is wanted while monitored when nothing is out yet', () => {
    expect(seriesStatus({ monitored: true }, [later], new Set(), today)).toBe('wanted');
    expect(seriesStatus({ monitored: false }, [], new Set(), today)).toBe('missing');
  });
});

describe('looking up', () => {
  const metadata = new FakeMetadataProvider({ entries: [{ title: severance, children }] });

  it('finds a series by TMDB or TVDB id, with its seasons', async () => {
    expect(await lookUpSeries(metadata, { tvdb: '371980' })).toBe(severance);
    expect(await lookUpSeries(metadata, { tmdb: '1' })).toBeUndefined();
    expect(await fetchSeasons(metadata, { tmdb: '95396' })).toBe(children);
  });

  it('keeps what the library needs, sorted without "The"', () => {
    expect(newSeries(severance, { monitored: false, rootFolder: '/tv' })).toEqual({
      mediaType: 'series',
      title: 'The Severance',
      sortTitle: 'Severance',
      year: 2022,
      externalIds: { tmdb: '95396', tvdb: '371980' },
      alternativeTitles: [],
      posterUrl: 'https://image.tmdb.org/t/p/w500/s.jpg',
      monitored: false,
      waitForMatch: false,
      rootFolder: '/tv',
    });
  });
});

describe('seasonsToStore', () => {
  it('monitors every season but specials when the series is monitored, and counts episodes', () => {
    const { seasons, episodes } = seasonsToStore(children, true);
    expect(seasons).toEqual([
      { seasonNumber: 0, name: 'Specials', monitored: false, episodeCount: 1 },
      { seasonNumber: 1, name: 'Season 1', monitored: true, episodeCount: 2 },
      { seasonNumber: 2, monitored: true, episodeCount: 1 },
    ]);
    expect(episodes.map((e) => e.monitored)).toEqual([false, true, true, true]);
  });

  it("follows a stored season's choice for new episodes", () => {
    const { episodes } = seasonsToStore(children, true, [{ seasonNumber: 1, monitored: false }]);
    expect(episodes.map((e) => e.monitored)).toEqual([false, false, false, true]);
    expect(seasonsToStore(children, false).seasons.every((s) => !s.monitored)).toBe(true);
  });
});
