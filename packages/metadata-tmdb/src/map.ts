import {
  IsoDateSchema,
  LanguageCodeSchema,
  MetadataEpisodeSchema,
  MetadataSeasonSchema,
  MetadataTitleSchema,
} from '@arrhub/contracts';
import type {
  IsoDate,
  LanguageCode,
  MediaType,
  MetadataEpisode,
  MetadataSeason,
  MetadataTitle,
} from '@arrhub/contracts';
import { defaultImageUrl } from './client.js';
import type { TmdbMovie, TmdbMovieDetails, TmdbSeason, TmdbTv, TmdbTvDetails } from './schemas.js';

// Big enough for a phone's screen at 3x. TMDB scales these, and `original` can be huge.
const posterSize = 'w500';
const backdropSize = 'w1280';

/** `base` ends in a slash. */
const imageAddress = (base: string, size: string, path: string | null | undefined) =>
  path && /^\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(path) ? `${base}${size}${path}` : undefined;

/** Leaves out the fields that have no value. */
const defined = <T extends object>(fields: T): T =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

const nonEmpty = (value: string | null | undefined) => value?.trim() || undefined;

const dateOf = (value: string | null | undefined): IsoDate | undefined => {
  const result = IsoDateSchema.safeParse(value);
  return result.success && Number(result.data.slice(0, 4)) >= 1800 ? result.data : undefined;
};

// TMDB's codes are ISO 639-1, except these.
const languageCodes: Record<string, string | undefined> = { cn: 'yue', xx: undefined };

const languageOf = (value: string | null | undefined): LanguageCode | undefined => {
  if (!value) return undefined;
  const code = value in languageCodes ? languageCodes[value] : value;
  const result = LanguageCodeSchema.safeParse(code);
  return result.success ? result.data : undefined;
};

const minutes = (value: number | null | undefined) =>
  value && value > 0 ? Math.round(value) : undefined;

interface Fields {
  mediaType: MediaType;
  id: number;
  title: string;
  originalTitle: string | null | undefined;
  date: string | null | undefined;
  originalLanguage: string | null | undefined;
  overview: string | null | undefined;
  posterPath: string | null | undefined;
  backdropPath: string | null | undefined;
  runtime?: number | null | undefined;
  imdb?: string | null | undefined;
  tvdb?: number | null | undefined;
  alternativeTitles?: readonly { title: string }[] | undefined;
  episodeCount?: number | null | undefined;
  imageUrl: string;
}

/** Throws when even the checked fields don't make a title, which only a very odd answer can do. */
const titleOf = (fields: Fields): MetadataTitle => {
  const title = fields.title.trim();
  const originalTitle = nonEmpty(fields.originalTitle);
  const releaseDate = dateOf(fields.date);
  const imdb = fields.imdb && /^tt\d+$/.test(fields.imdb) ? fields.imdb : undefined;
  const known = new Set([title, originalTitle]);
  const alternativeTitles = [
    ...new Set((fields.alternativeTitles ?? []).map((entry) => entry.title.trim())),
  ].filter((name) => name !== '' && !known.has(name));
  return MetadataTitleSchema.parse(
    defined({
      mediaType: fields.mediaType,
      title,
      originalTitle: originalTitle === title ? undefined : originalTitle,
      year: releaseDate && Number(releaseDate.slice(0, 4)),
      releaseDate,
      runtimeMinutes: minutes(fields.runtime),
      originalLanguage: languageOf(fields.originalLanguage),
      overview: nonEmpty(fields.overview),
      externalIds: defined({
        tmdb: String(fields.id),
        imdb,
        tvdb: fields.tvdb && fields.tvdb > 0 ? String(fields.tvdb) : undefined,
      }),
      alternativeTitles,
      posterUrl: imageAddress(fields.imageUrl, posterSize, fields.posterPath),
      backdropUrl: imageAddress(fields.imageUrl, backdropSize, fields.backdropPath),
      episodeCount: fields.episodeCount ?? undefined,
    }),
  );
};

/** `imageUrl` is where TMDB's images are, ending in a slash. */
export const movieTitle = (
  movie: TmdbMovie | TmdbMovieDetails,
  imageUrl = defaultImageUrl,
): MetadataTitle =>
  titleOf({
    imageUrl,
    mediaType: 'film',
    id: movie.id,
    title: movie.title,
    originalTitle: movie.original_title,
    date: movie.release_date,
    originalLanguage: movie.original_language,
    overview: movie.overview,
    posterPath: movie.poster_path,
    backdropPath: movie.backdrop_path,
    ...('runtime' in movie && {
      runtime: movie.runtime,
      imdb: movie.imdb_id,
      alternativeTitles: movie.alternative_titles?.titles,
    }),
  });

export const tvTitle = (tv: TmdbTv | TmdbTvDetails, imageUrl = defaultImageUrl): MetadataTitle =>
  titleOf({
    imageUrl,
    mediaType: 'series',
    id: tv.id,
    title: tv.name,
    originalTitle: tv.original_name,
    date: tv.first_air_date,
    originalLanguage: tv.original_language,
    overview: tv.overview,
    posterPath: tv.poster_path,
    backdropPath: tv.backdrop_path,
    ...('seasons' in tv && {
      // TMDB has mostly stopped filling episode_run_time.
      runtime: tv.episode_run_time?.[0] ?? tv.last_episode_to_air?.runtime,
      imdb: tv.external_ids?.imdb_id,
      tvdb: tv.external_ids?.tvdb_id,
      alternativeTitles: tv.alternative_titles?.results,
      episodeCount: tv.number_of_episodes,
    }),
  });

/** The titles in a list that can be read, leaving out adult ones. */
export const titlesOf = <T extends TmdbMovie | TmdbTv>(
  items: readonly (T | null)[],
  toTitle: (item: T) => MetadataTitle,
): MetadataTitle[] =>
  items.flatMap((item) => {
    if (!item || item.adult) return [];
    try {
      return [toTitle(item)];
    } catch {
      return [];
    }
  });

export const seasonOf = (season: {
  season_number: number;
  name?: string | null | undefined;
  air_date?: string | null | undefined;
  overview?: string | null | undefined;
}): MetadataSeason =>
  MetadataSeasonSchema.parse(
    defined({
      seasonNumber: season.season_number,
      name: nonEmpty(season.name),
      airDate: dateOf(season.air_date),
      overview: nonEmpty(season.overview),
    }),
  );

/** Episodes numbered from 1. TMDB sometimes has an episode 0, which no release can name. */
export const episodesOf = (season: TmdbSeason): MetadataEpisode[] =>
  season.episodes
    .filter((episode) => episode.episode_number >= 1)
    .map((episode) =>
      MetadataEpisodeSchema.parse(
        defined({
          seasonNumber: season.season_number,
          episodeNumber: episode.episode_number,
          title: nonEmpty(episode.name),
          airDate: dateOf(episode.air_date),
          overview: nonEmpty(episode.overview),
          runtimeMinutes: minutes(episode.runtime),
        }),
      ),
    );
