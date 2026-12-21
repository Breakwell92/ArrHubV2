// What the stack holds: one film, one series episode and one anime episode, each with a release
// that the fake indexer offers and the seeder shares. None of it comes from TMDB or AniList.
import type { ExternalIds, MediaType } from '@arrhub/contracts';

export interface TestRelease {
  mediaType: MediaType;
  /** The library title, as it is seeded. */
  title: string;
  year: number;
  runtimeMinutes: number;
  /**
   * Made up, and never looked up: the stack has no TMDB key, and AniList is only asked about an
   * anime with an AniList id.
   */
  externalIds: ExternalIds;
  /** For a series or anime, the one episode that is seeded. */
  episode?: { title: string; airDate: string; absoluteNumber?: number };
  /** The release name, and the name of its one file without `.mkv`. */
  releaseName: string;
  /** The Torznab category it is listed in. */
  category: number;
  /** The size the indexer gives, so the quality profile's size limits pass. */
  listedBytes: number;
  /** Where the import puts it, inside the media folder for its type. */
  libraryPath: string[];
}

const mib = 1024 ** 2;

export const testReleases: Record<MediaType & ('film' | 'series' | 'anime'), TestRelease> = {
  film: {
    mediaType: 'film',
    title: 'Test Film',
    year: 2024,
    runtimeMinutes: 100,
    externalIds: { imdb: 'tt9999901' },
    releaseName: 'Test.Film.2024.1080p.WEB-DL.H264-ARRHUB',
    category: 2040,
    listedBytes: 1500 * mib,
    libraryPath: ['Test Film (2024)', 'Test Film (2024) WEBDL-1080p.mkv'],
  },
  series: {
    mediaType: 'series',
    title: 'Test Show',
    year: 2024,
    runtimeMinutes: 45,
    externalIds: { tvdb: '9999902' },
    episode: { title: 'Pilot', airDate: '2024-01-10' },
    releaseName: 'Test.Show.S01E01.1080p.WEB-DL.H264-ARRHUB',
    category: 5040,
    listedBytes: 900 * mib,
    libraryPath: ['Test Show', 'Season 1', 'Test Show - S01E01 - Pilot WEBDL-1080p.mkv'],
  },
  anime: {
    mediaType: 'anime',
    title: 'Test Anime',
    year: 2024,
    runtimeMinutes: 24,
    externalIds: { anidb: '99903' },
    episode: { title: 'First Light', airDate: '2024-04-05', absoluteNumber: 1 },
    releaseName: '[ArrHub] Test Anime - 01 (WEB 1080p x264 AAC)',
    category: 5070,
    listedBytes: 400 * mib,
    libraryPath: [
      'Test Anime',
      'Season 1',
      'Test Anime - S01E01 - 001 - First Light WEBDL-1080p.mkv',
    ],
  },
};

export const fileNameOf = (release: Pick<TestRelease, 'releaseName'>): string =>
  `${release.releaseName}.mkv`;
