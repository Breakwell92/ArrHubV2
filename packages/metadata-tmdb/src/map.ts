import {
  IsoDateSchema,
  LanguageCodeSchema,
  MetadataDetailsSchema,
  MetadataEpisodeSchema,
  MetadataPersonSchema,
  MetadataSeasonSchema,
  MetadataTitleSchema,
} from '@arrhub/contracts';
import type {
  IsoDate,
  LanguageCode,
  MediaType,
  MetadataCastMember,
  MetadataDetails,
  MetadataEpisode,
  MetadataPerson,
  MetadataPersonCredit,
  MetadataSeason,
  MetadataTitle,
} from '@arrhub/contracts';
import { defaultImageUrl } from './client.js';
import type {
  TmdbCredit,
  TmdbMovie,
  TmdbMovieDetails,
  TmdbMovieDetailsPage,
  TmdbPerson,
  TmdbSeason,
  TmdbTv,
  TmdbTvDetails,
  TmdbTvDetailsPage,
} from './schemas.js';

// Big enough for a phone's screen at 3x. TMDB scales these, and `original` can be huge.
const posterSize = 'w500';
const backdropSize = 'w1280';
const profileSize = 'w185';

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

// The detail and person views. Display only: none of this may reach a model.

/** How many of the cast, and of titles like it, a detail view shows. */
const castShown = 20;
const recommendationsShown = 20;
/** How many titles a person is best known for. */
const knownForShown = 8;

const genresOf = (genres: readonly ({ name: string } | null)[] | null | undefined) => [
  ...new Set((genres ?? []).flatMap((genre) => (genre?.name.trim() ? [genre.name.trim()] : []))),
];

const ratingOf = (value: number | null | undefined) =>
  value !== null && value !== undefined && value > 0 && value <= 10
    ? Math.round(value * 10) / 10
    : undefined;

const castMember = (
  person: { id: number; name: string; profile_path?: string | null | undefined },
  character: string | null | undefined,
  imageUrl: string,
): MetadataCastMember[] => {
  const name = person.name.trim();
  if (name === '') return [];
  return [
    defined({
      personId: String(person.id),
      name,
      character: nonEmpty(character),
      photoUrl: imageAddress(imageUrl, profileSize, person.profile_path),
    }),
  ];
};

const byOrder = <T extends { order?: number | null | undefined }>(items: readonly (T | null)[]) =>
  items
    .filter((item): item is T => item !== null)
    .sort((left, right) => (left.order ?? Infinity) - (right.order ?? Infinity));

export const movieDetails = (
  movie: TmdbMovieDetailsPage,
  imageUrl = defaultImageUrl,
): MetadataDetails =>
  MetadataDetailsSchema.parse({
    title: movieTitle(movie, imageUrl),
    genres: genresOf(movie.genres),
    ...defined({ rating: ratingOf(movie.vote_average) }),
    cast: byOrder(movie.credits?.cast ?? [])
      .flatMap((person) => castMember(person, person.character, imageUrl))
      .slice(0, castShown),
    characters: [],
    recommendations: titlesOf(movie.recommendations?.results ?? [], (item) =>
      movieTitle(item, imageUrl),
    ).slice(0, recommendationsShown),
  });

export const tvDetails = (tv: TmdbTvDetailsPage, imageUrl = defaultImageUrl): MetadataDetails =>
  MetadataDetailsSchema.parse({
    title: tvTitle(tv, imageUrl),
    genres: genresOf(tv.genres),
    ...defined({
      rating: ratingOf(tv.vote_average),
      // Specials are season 0, which isn't counted.
      seasonCount:
        tv.number_of_seasons ??
        tv.seasons?.filter((season) => season.season_number > 0).length ??
        undefined,
    }),
    cast: byOrder(tv.aggregate_credits?.cast ?? [])
      .flatMap((person) => {
        // The part they played most.
        const [role] = [...(person.roles ?? [])].sort(
          (left, right) => (right.episode_count ?? 0) - (left.episode_count ?? 0),
        );
        return castMember(person, role?.character, imageUrl);
      })
      .slice(0, castShown),
    characters: [],
    recommendations: titlesOf(tv.recommendations?.results ?? [], (item) =>
      tvTitle(item, imageUrl),
    ).slice(0, recommendationsShown),
  });

const creditTitle = (credit: TmdbCredit, imageUrl: string): MetadataTitle | undefined => {
  if (credit.adult) return undefined;
  try {
    return credit.media_type === 'movie' ? movieTitle(credit, imageUrl) : tvTitle(credit, imageUrl);
  } catch {
    return undefined;
  }
};

/**
 * A person, with each title once: those they are best known for first, by how many people rated
 * them, then the rest, newest first and undated last. Acting before crew work on the same title.
 */
export const personOf = (person: TmdbPerson, imageUrl = defaultImageUrl): MetadataPerson => {
  const credits = person.combined_credits;
  const all = [
    ...(credits?.cast ?? []).map((credit) => ({ credit, role: credit?.character })),
    ...(credits?.crew ?? []).map((credit) => ({ credit, role: credit?.job })),
  ];
  const seen = new Map<string, { title: MetadataTitle; role?: string; votes: number }>();
  for (const { credit, role } of all) {
    if (!credit) continue;
    const key = `${credit.media_type}:${String(credit.id)}`;
    if (seen.has(key)) continue;
    const title = creditTitle(credit, imageUrl);
    if (!title) continue;
    const named = nonEmpty(role);
    seen.set(key, { title, ...(named && { role: named }), votes: credit.vote_count ?? 0 });
  }
  const entries = [...seen.values()];
  // In order, the most rated first.
  const known = new Set(
    entries
      .filter((entry) => entry.votes > 0)
      .sort((left, right) => right.votes - left.votes)
      .slice(0, knownForShown),
  );
  const newestFirst = (left: { title: MetadataTitle }, right: { title: MetadataTitle }) =>
    (right.title.releaseDate ?? '').localeCompare(left.title.releaseDate ?? '');
  const ordered: MetadataPersonCredit[] = [
    ...[...known].map(({ title, role }) => defined({ title, role, knownFor: true })),
    ...entries
      .filter((entry) => !known.has(entry))
      .sort(newestFirst)
      .map(({ title, role }) => defined({ title, role, knownFor: false })),
  ];
  return MetadataPersonSchema.parse(
    defined({
      personId: String(person.id),
      name: person.name.trim(),
      biography: nonEmpty(person.biography),
      photoUrl: imageAddress(imageUrl, profileSize, person.profile_path),
      birthday: dateOf(person.birthday),
      department: nonEmpty(person.known_for_department),
      credits: ordered,
    }),
  );
};
