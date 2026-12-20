import { createHash } from 'node:crypto';
import { LanguageCodeSchema } from '@arrhub/contracts';
import { contextOf } from './database.js';
import type { Database } from './database.js';
import { createRepositories } from './repositories/index.js';
import type { EpisodeInput } from './repositories/episodes.js';
import type { NewQualityProfile } from './repositories/quality.js';
import type { NewTitle } from './repositories/titles.js';

interface SeedTitle {
  title: Omit<NewTitle, 'qualityProfileId'>;
  // The first season, with the first few of its episodes.
  season?: { episodeCount: number; episodes: [title: string, airDate: string][] };
}

const seededAt = '2026-01-01T00:00:00.000Z';

const profile: NewQualityProfile = {
  name: 'HD-1080p',
  allowedQualities: ['HDTV-1080p', 'WEBRip-1080p', 'WEBDL-1080p', 'Bluray-1080p'],
  sizeLimits: [],
  upgradeUntilQuality: 'Bluray-1080p',
  allowUpgrades: true,
};

const language = (code: string) => LanguageCodeSchema.parse(code);

const library: SeedTitle[] = [
  {
    title: {
      mediaType: 'film',
      title: 'The Matrix',
      sortTitle: 'Matrix',
      year: 1999,
      releaseDate: '1999-03-31',
      runtimeMinutes: 136,
      originalLanguage: language('en'),
      externalIds: { tmdb: '603', imdb: 'tt0133093' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    },
  },
  {
    title: {
      mediaType: 'film',
      title: 'Spirited Away',
      originalTitle: '千と千尋の神隠し',
      year: 2001,
      releaseDate: '2001-07-20',
      runtimeMinutes: 125,
      originalLanguage: language('ja'),
      externalIds: { tmdb: '129', imdb: 'tt0245429' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      languagePreference: 'english_preferred',
    },
  },
  {
    title: {
      mediaType: 'film',
      title: 'Amélie',
      originalTitle: "Le Fabuleux Destin d'Amélie Poulain",
      year: 2001,
      releaseDate: '2001-04-25',
      runtimeMinutes: 122,
      originalLanguage: language('fr'),
      externalIds: { tmdb: '194', imdb: 'tt0211915' },
      alternativeTitles: [],
      monitored: false,
      waitForMatch: false,
      languagePreference: 'original_preferred',
    },
  },
  {
    title: {
      mediaType: 'series',
      title: 'Breaking Bad',
      year: 2008,
      releaseDate: '2008-01-20',
      runtimeMinutes: 47,
      originalLanguage: language('en'),
      externalIds: { tvdb: '81189', tmdb: '1396', imdb: 'tt0903747' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    },
    season: {
      episodeCount: 7,
      episodes: [
        ['Pilot', '2008-01-20'],
        ["Cat's in the Bag...", '2008-01-27'],
        ["...And the Bag's in the River", '2008-02-10'],
      ],
    },
  },
  {
    title: {
      mediaType: 'series',
      title: 'Dark',
      year: 2017,
      releaseDate: '2017-12-01',
      runtimeMinutes: 53,
      originalLanguage: language('de'),
      externalIds: { tvdb: '334824', tmdb: '70523', imdb: 'tt5753856' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      languagePreference: 'english_required',
    },
    season: {
      episodeCount: 10,
      episodes: [
        ['Secrets', '2017-12-01'],
        ['Lies', '2017-12-01'],
        ['Past and Present', '2017-12-01'],
      ],
    },
  },
  {
    title: {
      mediaType: 'anime',
      title: 'Cowboy Bebop',
      originalTitle: 'カウボーイビバップ',
      year: 1998,
      releaseDate: '1998-04-03',
      runtimeMinutes: 24,
      originalLanguage: language('ja'),
      externalIds: { anilist: '1', anidb: '23', tvdb: '76885' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    },
    season: {
      episodeCount: 26,
      episodes: [
        ['Asteroid Blues', '1998-10-24'],
        ['Stray Dog Strut', '1998-10-31'],
        ['Honky Tonk Women', '1998-11-07'],
      ],
    },
  },
  {
    title: {
      mediaType: 'anime',
      title: "Frieren: Beyond Journey's End",
      originalTitle: '葬送のフリーレン',
      year: 2023,
      releaseDate: '2023-09-29',
      runtimeMinutes: 24,
      originalLanguage: language('ja'),
      externalIds: { anilist: '154587', anidb: '17617', tvdb: '424536' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    },
    season: {
      episodeCount: 28,
      episodes: [
        ["The Journey's End", '2023-09-29'],
        ["It Didn't Have to Be Magic...", '2023-09-29'],
        ['Killing Magic', '2023-09-29'],
      ],
    },
  },
];

/**
 * Adds a few films, series and anime to develop against. The same rows, ids and dates every time,
 * and running it again adds only what is missing.
 */
export function seedDatabase(database: Database): void {
  const context = contextOf(database);
  // Repositories that make the same ids on every run, from a name for what is being added.
  const repositoriesFor = (name: string) => {
    let count = 0;
    return createRepositories({
      db: context.db,
      now: () => seededAt,
      newId: () => stableId(`${name}#${String(count++)}`),
    });
  };

  database.transaction(() => {
    const qualityProfileId =
      database.qualityProfiles.list().find((item) => item.name === profile.name)?.id ??
      repositoriesFor('quality profile').qualityProfiles.create(profile).id;

    for (const { title, season } of library) {
      const alreadyThere = database.titles
        .list({ mediaType: title.mediaType })
        .some((item) => sharesExternalId(item.externalIds, title.externalIds));
      if (alreadyThere) continue;

      const repositories = repositoriesFor(`${title.mediaType} ${title.title}`);
      const { id } = repositories.titles.create({ ...title, qualityProfileId });
      if (!season) continue;
      repositories.seasons.upsert(id, [
        {
          seasonNumber: 1,
          name: 'Season 1',
          monitored: true,
          episodeCount: season.episodeCount,
          ...(season.episodes[0] && { airDate: season.episodes[0][1] }),
        },
      ]);
      repositories.episodes.upsert(
        id,
        season.episodes.map(([name, airDate], index): EpisodeInput => ({
          seasonNumber: 1,
          episodeNumber: index + 1,
          ...(title.mediaType === 'anime' && { absoluteNumber: index + 1 }),
          title: name,
          airDate,
          monitored: true,
        })),
      );
    }
  });
}

const sharesExternalId = (left: NewTitle['externalIds'], right: NewTitle['externalIds']) =>
  Object.entries(right).some(([provider, value]) => left[provider as keyof typeof left] === value);

/** A UUID made from a name, so the same name always gives the same id. */
function stableId(name: string): string {
  const hex = createHash('sha256').update(name).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}
