import { ApiError } from '@arrhub/contracts/client';
import type { Client } from '@arrhub/contracts/client';
import { z } from 'zod';
import { defineTool, jsonReply } from '../registry/tool.js';

/*
 * TMDB: films and series are looked up with ArrHub's TMDB-backed search on the server, from the
 * user's own words, but none of what TMDB answers comes back. The server keeps it and answers
 * opaque candidate handles (`cand_...`), each with its media type and library state, which are
 * ArrHub's own. The app shows the person each handle's name; add_title takes a handle in place of
 * ids. So the tool declares `tmdb-handles`, and an `output` shape the loader checks: an object with
 * a handle may hold only the handle, type, state and ArrHub title id, and every answer must fit
 * the shape exactly before it is sent.
 *
 * Anime come from AniList, whose names, years and formats may reach a model.
 */

const typeSchema = z.enum(['film', 'series', 'anime']);
const stateSchema = z.enum(['owned', 'wanted', 'new']);

const AnimeSchema = z.strictObject({
  anilistId: z.string(),
  name: z.string(),
  nameFrom: z.literal('anilist'),
  year: z.number().int().optional(),
  format: z.enum(['tv', 'movie', 'ova', 'ona', 'special']).optional(),
  state: stateSchema,
  titleId: z.string().optional(),
});

const CandidateSchema = z.strictObject({
  handle: z.string(),
  type: z.enum(['film', 'series']),
  state: stateSchema,
  titleId: z.string().optional(),
});

export const FindTitleOutput = z.strictObject({
  anime: z.array(AnimeSchema),
  candidates: z.array(CandidateSchema),
  notes: z.array(z.string()),
});
export type FindTitleAnswer = z.infer<typeof FindTitleOutput>;

const handleNote =
  'Film and series candidates have no name here: the app shows the user the name of each ' +
  'handle. Ask the user which one they mean, then pass its handle to add_title. A handle lasts ' +
  'an hour.';

/** Why a search failed, in words that can't carry anything the server found. */
const failure = (what: string, error: unknown): string => {
  if (error instanceof ApiError && error.status === 502) {
    return `The ${what} search did not answer. Try again later.`;
  }
  return `The ${what} search failed.`;
};

const findAnime = async (
  api: Client,
  query: string,
  year: number | undefined,
  limit: number,
  signal: AbortSignal,
) => {
  const found = await api.discovery.anime({
    query: {
      search: query,
      ...(year !== undefined && { yearFrom: year, yearTo: year }),
      sort: 'match',
      limit,
    },
    signal,
  });
  return found.items.map((item): z.infer<typeof AnimeSchema> => ({
    anilistId: item.anilistId,
    name: item.name,
    nameFrom: 'anilist',
    ...(item.year !== undefined && { year: item.year }),
    ...(item.format !== undefined && { format: item.format }),
    state: item.state,
    ...(item.titleId !== undefined && { titleId: item.titleId }),
  }));
};

const findCandidates = async (
  api: Client,
  mediaType: 'film' | 'series',
  query: string,
  year: number | undefined,
  limit: number,
  signal: AbortSignal,
) => {
  // The server's search takes a year at the end of the words, as a person types it.
  const words = year === undefined ? query : `${query} ${String(year)}`;
  const found = await api.discovery.findCandidates({
    body: { query: words, mediaType, limit },
    signal,
  });
  // Only the fields the output allows, so nothing else the server answered goes on.
  return found.candidates.map((candidate): z.infer<typeof CandidateSchema> => ({
    handle: candidate.handle,
    type: candidate.mediaType,
    state: candidate.state,
    ...(candidate.titleId !== undefined && { titleId: candidate.titleId }),
  }));
};

export default defineTool({
  name: 'find_title',
  title: 'Find a title',
  description:
    'Looks up a film, series or anime by name, with a year if the user gave one, and says ' +
    'whether each is owned, wanted or new to the library. Anime come with their AniList name, ' +
    'year, format and id. Films and series come only as opaque handles, with no name: the app ' +
    "shows the user the names, so ask which one they mean. Put the user's own words in `query`. " +
    'Pass an anime id or a handle to add_title. Changes nothing.',
  input: z.object({
    query: z
      .string()
      .trim()
      .min(2)
      .max(200)
      .describe("The title or a description of it, in the user's words"),
    year: z.number().int().min(1900).max(2100).optional().describe('When the user gave one'),
    mediaType: z
      .array(typeSchema)
      .min(1)
      .default(['film', 'series', 'anime'])
      .describe('Which kinds to look for. All three unless the user said'),
    limit: z.number().int().min(1).max(10).default(5).describe('The most of each kind'),
  }),
  sources: ['user', 'arrhub', 'anilist', 'tmdb-handles'],
  output: FindTitleOutput,
  annotations: { readOnlyHint: true, openWorldHint: true },
  run: async ({ query, year, mediaType, limit }, { api, mcp }) => {
    const signal = mcp.mcpReq.signal;
    const kinds = [...new Set(mediaType)];
    const notes: string[] = [];
    const settle = async <T>(what: string, work: Promise<T[]>): Promise<T[]> => {
      try {
        return await work;
      } catch (error) {
        signal.throwIfAborted();
        notes.push(failure(what, error));
        return [];
      }
    };
    const [anime, films, series] = await Promise.all([
      kinds.includes('anime')
        ? settle('anime', findAnime(api, query, year, limit, signal))
        : Promise.resolve([]),
      kinds.includes('film')
        ? settle('film', findCandidates(api, 'film', query, year, limit, signal))
        : Promise.resolve([]),
      kinds.includes('series')
        ? settle('series', findCandidates(api, 'series', query, year, limit, signal))
        : Promise.resolve([]),
    ]);
    const candidates = [...films, ...series];
    if (candidates.length > 0) notes.unshift(handleNote);
    if (anime.length === 0 && candidates.length === 0 && notes.length === 0) {
      notes.push('Nothing was found. Ask the user for another name or the year.');
    }
    const answer: FindTitleAnswer = { anime, candidates, notes };
    return jsonReply(answer);
  },
});
