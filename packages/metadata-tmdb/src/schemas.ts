import { z } from 'zod';

// Only the fields we use, so a cached answer stays small. No transforms: a cached answer is checked
// again with the same schema when it is read.

const text = z.string().nullish();

const movie = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  original_title: text,
  original_language: text,
  overview: text,
  release_date: text,
  poster_path: text,
  backdrop_path: text,
  adult: z.boolean().nullish(),
});
export type TmdbMovie = z.infer<typeof movie>;

const tv = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  original_name: text,
  original_language: text,
  overview: text,
  first_air_date: text,
  poster_path: text,
  backdrop_path: text,
  adult: z.boolean().nullish(),
});
export type TmdbTv = z.infer<typeof tv>;

/** A list in which one bad entry becomes null rather than losing the rest. */
const listOf = <T extends z.ZodType>(item: T) =>
  z
    .array(item.nullable().catch(null))
    .refine(
      (items) => items.length === 0 || items.some((entry) => entry !== null),
      'no entry could be read',
    );

export const MoviePageSchema = z.object({ results: listOf(movie) });
export const TvPageSchema = z.object({ results: listOf(tv) });

export const FindSchema = z.object({ movie_results: listOf(movie), tv_results: listOf(tv) });

const alternativeTitle = z.object({ title: z.string() });

export const MovieDetailsSchema = movie.extend({
  runtime: z.number().nullish(),
  imdb_id: text,
  alternative_titles: z.object({ titles: z.array(alternativeTitle) }).nullish(),
});
export type TmdbMovieDetails = z.infer<typeof MovieDetailsSchema>;

const seasonSummary = z.object({
  season_number: z.number().int().min(0),
  name: text,
  air_date: text,
  overview: text,
  episode_count: z.number().int().nullish(),
});

export const TvDetailsSchema = tv.extend({
  episode_run_time: z.array(z.number()).nullish(),
  last_episode_to_air: z.object({ runtime: z.number().nullish() }).nullish(),
  number_of_episodes: z.number().int().nullish(),
  seasons: z.array(seasonSummary).nullish(),
  alternative_titles: z.object({ results: z.array(alternativeTitle) }).nullish(),
  external_ids: z.object({ imdb_id: text, tvdb_id: z.number().int().nullish() }).nullish(),
});
export type TmdbTvDetails = z.infer<typeof TvDetailsSchema>;

export const SeasonSchema = seasonSummary.extend({
  episodes: z.array(
    z.object({
      episode_number: z.number().int(),
      name: text,
      air_date: text,
      overview: text,
      runtime: z.number().nullish(),
    }),
  ),
});
export type TmdbSeason = z.infer<typeof SeasonSchema>;

/** Seasons appended to the series with `append_to_response=season/1,season/2`. */
export const seasonBatchSchema = (seasonNumbers: readonly number[]) =>
  z.object(
    Object.fromEntries(
      seasonNumbers.map((number) => [`season/${String(number)}`, SeasonSchema.nullish()]),
    ),
  );

// The detail and person views. Display only.

const genres = z.array(z.object({ name: z.string() }).nullable()).nullish();
const score = z.number().nullish();

/** Bad entries are dropped, and an empty list is fine. */
const looseList = <T extends z.ZodType>(item: T) => z.array(item.nullable().catch(null));

const castMember = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  profile_path: text,
  character: text,
  order: z.number().nullish(),
});

export const MovieDetailsPageSchema = MovieDetailsSchema.extend({
  genres,
  vote_average: score,
  credits: z.object({ cast: looseList(castMember) }).nullish(),
  recommendations: z.object({ results: looseList(movie) }).nullish(),
});
export type TmdbMovieDetailsPage = z.infer<typeof MovieDetailsPageSchema>;

const aggregateCastMember = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  profile_path: text,
  roles: z.array(z.object({ character: text, episode_count: z.number().nullish() })).nullish(),
  total_episode_count: z.number().nullish(),
  order: z.number().nullish(),
});

export const TvDetailsPageSchema = TvDetailsSchema.extend({
  genres,
  vote_average: score,
  number_of_seasons: z.number().int().nullish(),
  aggregate_credits: z.object({ cast: looseList(aggregateCastMember) }).nullish(),
  recommendations: z.object({ results: looseList(tv) }).nullish(),
});
export type TmdbTvDetailsPage = z.infer<typeof TvDetailsPageSchema>;

const creditFields = {
  character: text,
  job: text,
  vote_count: z.number().nullish(),
};

const movieCredit = movie.extend({ media_type: z.literal('movie'), ...creditFields });
const tvCredit = tv.extend({ media_type: z.literal('tv'), ...creditFields });
export type TmdbCredit = z.infer<typeof movieCredit> | z.infer<typeof tvCredit>;

const credit = z.discriminatedUnion('media_type', [movieCredit, tvCredit]);

export const PersonSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  biography: text,
  birthday: text,
  profile_path: text,
  known_for_department: text,
  combined_credits: z.object({ cast: looseList(credit), crew: looseList(credit) }).nullish(),
});
export type TmdbPerson = z.infer<typeof PersonSchema>;
