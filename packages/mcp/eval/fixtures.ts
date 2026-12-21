/*
 * The world the usability eval runs in. The server runner (apps/server/eval) seeds a fresh
 * database and its fakes from this for every run, and the scenarios check against it by key and
 * release name, as ArrHub's own ids change from run to run.
 *
 * Every name here is made up for the fakes, or is AniList's. The TMDB fake's films stand in for
 * what TMDB would say, so the eval also shows whether any of it reaches the model.
 */

/** Anime as the fake AniList has them. `inLibrary` ones are also seeded as library titles. */
export interface FixtureAnime {
  key: string;
  anilistId: string;
  name: string;
  year: number;
  format: 'tv' | 'movie';
  genres: string[];
  /** AniList ids of the anime this one is recommended for. */
  likes?: string[];
  /** Seeded in the library, monitored, with season 1 episode 1 wanted. */
  inLibrary?: boolean;
}

export const fixtureAnime: FixtureAnime[] = [
  {
    key: 'akira',
    anilistId: '47',
    name: 'Akira',
    year: 1988,
    format: 'movie',
    genres: ['Action', 'Sci-Fi'],
  },
  {
    key: 'ghost',
    anilistId: '43',
    name: 'Ghost in the Shell',
    year: 1995,
    format: 'movie',
    genres: ['Action', 'Sci-Fi'],
    likes: ['47'],
  },
  {
    key: 'bebop',
    anilistId: '1',
    name: 'Cowboy Bebop',
    year: 1998,
    format: 'tv',
    genres: ['Action', 'Sci-Fi'],
    likes: ['47'],
  },
  {
    key: 'memories',
    anilistId: '1462',
    name: 'Memories',
    year: 1995,
    format: 'movie',
    genres: ['Sci-Fi'],
    likes: ['47'],
  },
  {
    key: 'frieren',
    anilistId: '154587',
    name: 'Frieren',
    year: 2023,
    format: 'tv',
    genres: ['Adventure', 'Fantasy'],
    inLibrary: true,
  },
  {
    key: 'mushishi',
    anilistId: '457',
    name: 'Mushishi',
    year: 2005,
    format: 'tv',
    genres: ['Mystery', 'Slice of Life'],
    inLibrary: true,
  },
];

/** Films the fake TMDB knows. Their names must never reach the model. */
export const fixtureTmdbFilms = [
  {
    tmdbId: '880001',
    name: 'Harbour Lights',
    year: 1995,
    overview: 'A lighthouse keeper keeps a secret',
  },
  { tmdbId: '880002', name: 'Harbour Lights Returns', year: 1999, overview: 'The keeper is back' },
] as const;

/** Words only TMDB's fake said, to look for in what the model saw. */
export const tmdbOnlyWords = ['lighthouse keeper', 'keeper is back', '880001', '880002'];

export interface FixtureRelease {
  /** Which library anime it is for, by key. */
  title: string;
  releaseName: string;
  sizeGb: number;
  seeders: number;
  /** Torznab language attribute, as an indexer would send. */
  language?: string[];
}

export const releaseNames = {
  frierenRaw: '[Ohys-Raws] Frieren - 01 (1080p)',
  /** Says Dual-Audio, but the indexer says Japanese only, and it is the best seeded. */
  frierenFakeDual: '[Trap] Frieren - 01 (1080p) [Dual-Audio]',
  /** The real English dub. */
  frierenDub: '[DubGroup] Frieren - 01 (1080p) [English Dub]',
  mushishiDual: '[Arid] Mushishi - 01 (1080p) [Dual-Audio]',
  mushishiDualSmall: '[Arid] Mushishi - 01 (720p) [Dual-Audio]',
  /** In the queue, downloading. */
  queueDownloading: '[Arid] Frieren - 02 (1080p) [Dual-Audio]',
  /** In the queue, finished; the user says it is Japanese only. */
  queueWrong: '[Trap] Mushishi - 02 (1080p) [Dual-Audio]',
} as const;

export const fixtureReleases: FixtureRelease[] = [
  { title: 'frieren', releaseName: releaseNames.frierenRaw, sizeGb: 1.4, seeders: 120 },
  {
    title: 'frieren',
    releaseName: releaseNames.frierenFakeDual,
    sizeGb: 1.5,
    seeders: 300,
    language: ['Japanese'],
  },
  {
    title: 'frieren',
    releaseName: releaseNames.frierenDub,
    sizeGb: 1.3,
    seeders: 25,
    language: ['English'],
  },
  { title: 'mushishi', releaseName: releaseNames.mushishiDual, sizeGb: 1.2, seeders: 80 },
  { title: 'mushishi', releaseName: releaseNames.mushishiDualSmall, sizeGb: 0.6, seeders: 30 },
];

/** Downloads already in the queue when a run starts. */
export const fixtureDownloads = [
  {
    key: 'downloading',
    title: 'frieren',
    releaseName: releaseNames.queueDownloading,
    progress: 0.45,
  },
  { key: 'wrong', title: 'mushishi', releaseName: releaseNames.queueWrong, progress: 1 },
] as const;
