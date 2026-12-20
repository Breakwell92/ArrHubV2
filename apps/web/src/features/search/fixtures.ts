import type { LibraryTitleDetail, Search, SearchRelease } from '@arrhub/contracts';

/** Test data for the search screen's tests. */
export const uuid = (kind: number, number: number) =>
  `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const titleId = uuid(1, 7) as LibraryTitleDetail['id'];
export const seasonId = uuid(2, 1);
export const episodeId = uuid(3, 6);
const indexer = (number: number) => uuid(14, number) as SearchRelease['indexerId'];
const releaseId = (number: number) => uuid(4, number) as SearchRelease['id'];
const gigabyte = 1_000_000_000;

export const release = (
  number: number,
  name: string,
  overrides: Partial<SearchRelease> = {},
): SearchRelease => ({
  id: releaseId(number),
  titleId,
  releaseName: name,
  parsed: {
    rawTitle: name,
    alternativeTitles: [],
    seasons: [1],
    episodes: [6],
    absoluteEpisodes: [],
    complete: false,
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
    quality: 'WEBDL-1080p',
    releaseGroup: name.split(' ')[0]?.replace(/[[\]]/g, ''),
  },
  indexerId: indexer(1),
  sizeBytes: 1.4 * gigabyte,
  maxSizeBytes: 4 * gigabyte,
  seeders: 88,
  publishDate: new Date(Date.now() - 5 * 3_600_000).toISOString(),
  createdAt: new Date().toISOString(),
  ...overrides,
});

export const searchId = uuid(5, 1) as Search['id'];

export const makeSearch = (overrides: Partial<Search> = {}): Search => ({
  id: searchId,
  titleId,
  status: 'done',
  createdAt: new Date().toISOString(),
  indexers: [
    { indexerId: indexer(1), name: 'Nyaa', status: 'done' },
    { indexerId: indexer(2), name: 'RuTor', status: 'failed', error: 'Cloudflare challenge' },
  ],
  releases: [
    release(1, '[Judas] Frieren - S01E06 [Dual-Audio]', {
      sizeBytes: 0.9 * gigabyte,
      seeders: 412,
    }),
    release(2, '[Yameii] Frieren - S01E06 [English Dub]'),
    release(3, 'Frieren.S01E06.2160p.REMUX-GRP', { sizeBytes: 23.5 * gigabyte }),
    release(4, '[SubsPlease] Frieren - 06 (1080p)'),
  ],
  entries: [
    {
      releaseId: releaseId(1),
      score: 92,
      reasons: ['Real dual audio'],
      meetsRequirements: true,
      qualityName: 'WEBDL-1080p',
    },
    { releaseId: releaseId(2), score: 85, reasons: ['English dub'], meetsRequirements: true },
  ],
  rejected: [
    { releaseId: releaseId(3), code: 'too_big', reason: 'Bigger than 4 GB' },
    { releaseId: releaseId(4), code: 'language', reason: 'No English audio' },
  ],
  ...overrides,
});

export const title = (): LibraryTitleDetail => ({
  id: titleId,
  mediaType: 'anime',
  title: 'Frieren',
  year: 2023,
  alternativeTitles: [],
  externalIds: { anilist: '154587' },
  monitored: true,
  waitForMatch: false,
  status: 'wanted',
  posterUrl: '/api/images/frieren',
  seasons: [
    {
      id: seasonId as never,
      titleId,
      seasonNumber: 1,
      monitored: true,
      episodeCount: 28,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
  episodes: [
    {
      id: episodeId as never,
      titleId,
      seasonNumber: 1,
      episodeNumber: 6,
      title: 'A Real Hero',
      monitored: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
  files: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});
