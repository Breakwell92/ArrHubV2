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
