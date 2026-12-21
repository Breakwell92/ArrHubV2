import { ApiError } from '@arrhub/contracts/client';
import { z } from 'zod';
import { defineTool, errorReply, jsonReply } from '../registry/tool.js';

/*
 * TMDB: suggesting films or series would mean sending the model TMDB's names, and its terms
 * forbid AI use, so this tool suggests anime only, from AniList, and says so plainly when asked
 * for anything else. It never calls the TMDB-backed search. The filters are the model's reading
 * of the user's own words; there is no watch history. Each anime has its AniList name, year,
 * format, genres and id, and whether it is owned, wanted or new to the library, which is
 * ArrHub's own state.
 */

const formatSchema = z.enum(['tv', 'movie', 'ova', 'ona', 'special']);
const stateSchema = z.enum(['owned', 'wanted', 'new']);

const SuggestionSchema = z.strictObject({
  anilistId: z.string(),
  name: z.string(),
  nameFrom: z.literal('anilist'),
  year: z.number().int().optional(),
  format: formatSchema.optional(),
  genres: z.array(z.string()),
  state: stateSchema,
  titleId: z.string().optional(),
});

export const SuggestTitlesOutput = z.strictObject({
  items: z.array(SuggestionSchema),
  like: z.strictObject({ anilistId: z.string(), name: z.string() }).optional(),
  note: z.string(),
});
export type SuggestTitlesAnswer = z.infer<typeof SuggestTitlesOutput>;

export const animeOnlyNote =
  'Suggestions are anime only, from AniList. ArrHub cannot suggest films or series, because ' +
  'their data comes from TMDB, whose terms forbid AI use.';

export const notAnimeNote =
  'ArrHub cannot suggest films or series: their data comes from TMDB, whose terms forbid AI ' +
  'use. Ask the user to name a film or series and look it up with find_title. For anime, ' +
  'call this again with mediaType anime.';

export default defineTool({
  name: 'suggest_titles',
  title: 'Suggest anime',
  description:
    'Suggests anime from AniList for what the user asks, such as "90s anime films like Akira", ' +
    'each with its name, year, format, genres, AniList id, and whether it is owned, wanted or ' +
    "new to the library. Turn the user's words into the filters. Anime only: it cannot suggest " +
    'films or series, and says so. Pass an AniList id to add_title. Changes nothing.',
  input: z.object({
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("What the user asked for, in the user's words"),
    mediaType: z
      .enum(['anime', 'film', 'series'])
      .default('anime')
      .describe('What the user wants. Only anime can be suggested'),
    like: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('An anime the user named, to find others like it'),
    search: z.string().trim().min(1).max(200).optional().describe('Words to match in names'),
    genres: z
      .array(z.string().trim().min(1).max(40))
      .max(5)
      .optional()
      .describe('AniList genres, all of which must match, such as Action, Sci-Fi or Slice of Life'),
    tags: z
      .array(z.string().trim().min(1).max(60))
      .max(5)
      .optional()
      .describe('AniList tags, such as Cyberpunk or Time Travel. Not used with `like`'),
    formats: z.array(formatSchema).max(5).optional().describe('movie for films, tv for series'),
    yearFrom: z.number().int().min(1900).max(2100).optional(),
    yearTo: z.number().int().min(1900).max(2100).optional(),
    season: z.enum(['winter', 'spring', 'summer', 'fall']).optional(),
    sort: z.enum(['popularity', 'score', 'trending', 'newest']).optional(),
    onlyNew: z.boolean().default(false).describe('Only anime not in the library yet'),
    limit: z.number().int().min(1).max(25).default(10),
  }),
  sources: ['user', 'arrhub', 'anilist'],
  output: SuggestTitlesOutput,
  annotations: { readOnlyHint: true, openWorldHint: true },
  run: async (input, { api, mcp }) => {
    if (input.mediaType !== 'anime') {
      const answer: SuggestTitlesAnswer = { items: [], note: notAnimeNote };
      return jsonReply(answer);
    }
    if (
      input.yearFrom !== undefined &&
      input.yearTo !== undefined &&
      input.yearFrom > input.yearTo
    ) {
      return errorReply('yearFrom is after yearTo. Swap them.');
    }
    let found;
    try {
      found = await api.discovery.anime({
        query: {
          ...(input.like !== undefined && { like: input.like }),
          ...(input.search !== undefined && { search: input.search }),
          ...(input.genres && { genres: input.genres }),
          ...(input.tags && { tags: input.tags }),
          ...(input.formats && { formats: input.formats }),
          ...(input.yearFrom !== undefined && { yearFrom: input.yearFrom }),
          ...(input.yearTo !== undefined && { yearTo: input.yearTo }),
          ...(input.season !== undefined && { season: input.season }),
          ...(input.sort !== undefined && { sort: input.sort }),
          // Ask for more when those in the library are to be left out.
          limit: Math.min(50, input.onlyNew ? input.limit * 2 : input.limit),
        },
        signal: mcp.mcpReq.signal,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 502) {
        return errorReply('AniList did not answer. Try again later.');
      }
      if (error instanceof ApiError && error.status === 400) {
        return errorReply('AniList could not take those filters. Try fewer, or other words.');
      }
      throw error;
    }
    const items = found.items
      .filter((item) => !input.onlyNew || item.state === 'new')
      .slice(0, input.limit)
      .map((item): z.infer<typeof SuggestionSchema> => ({
        anilistId: item.anilistId,
        name: item.name,
        nameFrom: 'anilist',
        ...(item.year !== undefined && { year: item.year }),
        ...(item.format !== undefined && { format: item.format }),
        genres: item.genres,
        state: item.state,
        ...(item.titleId !== undefined && { titleId: item.titleId }),
      }));
    let note = animeOnlyNote;
    if (input.like !== undefined && found.like === undefined) {
      note = `AniList has no anime by that name to find others like it. ${animeOnlyNote}`;
    } else if (items.length === 0) {
      note = `Nothing matched. Try fewer filters. ${animeOnlyNote}`;
    }
    const answer: SuggestTitlesAnswer = {
      items,
      ...(found.like && { like: found.like }),
      note,
    };
    return jsonReply(answer);
  },
});
