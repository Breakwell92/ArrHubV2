import type {
  ExternalIds,
  MediaType,
  MetadataResult,
  MetadataTitle,
  Title,
  TitleStatus,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { animeStatus } from '@arrhub/media-anime';
import { filmStatus } from '@arrhub/media-film';
import { seriesStatus } from '@arrhub/media-series';
import type { Config } from '../config/config.js';
import { imagePath } from './images/image-address.js';
import { gameLibraryStatus } from './library/games/status.js';
import { localDate } from './library/series/today.js';

// Shared by Discover and the title search. Not a feature: only folders in src/routes are.

/** A library title's status, as the library routes give it. */
export const statusOf = (database: Database, title: Title): TitleStatus => {
  const files = database.files.listByTitle(title.id);
  if (title.mediaType === 'film') return filmStatus(title, files.length);
  if (title.mediaType === 'game') return gameLibraryStatus(database, title);
  const episodes = database.episodes.listByTitle(title.id);
  const withFiles = new Set(files.flatMap((file) => file.episodeIds));
  const status = title.mediaType === 'anime' ? animeStatus : seriesStatus;
  return status(title, episodes, withFiles, localDate());
};

/** The ids a library title is matched by, as the library checks for one already added. */
const matchedBy: Record<MediaType, readonly (keyof ExternalIds)[]> = {
  film: ['tmdb', 'imdb'],
  series: ['tmdb', 'tvdb', 'imdb'],
  // A sequel often shares its TVDB id with the first season.
  anime: ['anilist'],
  music: [],
  game: ['igdb'],
};

const keysOf = (mediaType: MediaType, ids: ExternalIds) =>
  matchedBy[mediaType].flatMap((source) => {
    const id = ids[source];
    return id === undefined ? [] : [`${mediaType}:${source}=${id}`];
  });

/** Finds the library title a provider's title is, by its ids. */
export const libraryIndex = (titles: readonly Title[]) => {
  const byKey = new Map<string, Title>();
  for (const title of titles) {
    for (const key of keysOf(title.mediaType, title.externalIds)) {
      if (!byKey.has(key)) byKey.set(key, title);
    }
  }
  return (result: Pick<MetadataTitle, 'mediaType' | 'externalIds'>) =>
    keysOf(result.mediaType, result.externalIds)
      .map((key) => byKey.get(key))
      .find((title) => title !== undefined);
};

/**
 * Turns provider titles into results, with the poster through the image proxy and the library
 * state worked out now. Make one for each request.
 */
export const resultMaker = ({
  database,
  config,
}: {
  database: Database;
  config: Pick<Config, 'tmdbImageUrl'>;
}) => {
  const inLibrary = libraryIndex(database.titles.list());
  const statuses = new Map<Title['id'], TitleStatus>();
  const status = (title: Title) => {
    const known = statuses.get(title.id) ?? statusOf(database, title);
    statuses.set(title.id, known);
    return known;
  };
  return (title: MetadataTitle): MetadataResult => {
    const owned = inLibrary(title);
    const posterUrl = imagePath({ database, config }, title.posterUrl);
    return {
      mediaType: title.mediaType,
      ...(title.mediaType === 'anime' && title.format !== undefined && { format: title.format }),
      externalIds: title.externalIds,
      title: title.title,
      ...(title.year !== undefined && { year: title.year }),
      ...(title.releaseDate !== undefined && { releaseDate: title.releaseDate }),
      ...(title.overview !== undefined && { overview: title.overview }),
      ...(posterUrl !== undefined && { posterUrl }),
      ...(owned && { library: { titleId: owned.id, status: status(owned) } }),
    };
  };
};

/** Takes one from each list in turn, so a mixed list starts with every media type. */
export const interleave = <T>(lists: readonly (readonly T[])[]): T[] => {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, index) =>
    lists.flatMap((list) => (index < list.length ? [list[index] as T] : [])),
  ).flat();
};

const identity = ({ mediaType, externalIds }: Pick<MetadataResult, 'mediaType' | 'externalIds'>) =>
  `${mediaType}:${Object.entries(externalIds)
    .map(([source, id]) => `${source}=${id ?? ''}`)
    .sort()
    .join(',')}`;

/** Leaves out a title already in the list, which the screen would show twice. */
export const unique = <T extends Pick<MetadataResult, 'mediaType' | 'externalIds'>>(
  items: readonly T[],
): T[] => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = identity(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
