import { discoveryRoutes, PluginError } from '@arrhub/contracts';
import type {
  AnimeSuggestion,
  Candidate,
  ExternalIds,
  LibraryState,
  MediaType,
  MetadataTitle,
  Title,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { canBrowseAniList } from '@arrhub/metadata-anilist';
import type { AniListBrowser } from '@arrhub/metadata-anilist';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { libraryIndex, resultMaker, statusOf } from '../metadata-result.js';
import { rank, splitYear } from '../metadata-search/rank.js';
import { CandidateStore } from './candidates.js';
import type { StoredCandidate } from './candidates.js';

/*
 * Finding titles for the AI (the MCP tools find_title and suggest_titles), and showing what it
 * found to the person.
 *
 * TMDB's terms forbid AI use. Films and series are looked up as the title search does, but the
 * answer to findCandidates is opaque handles with the media type and library state, which are
 * ArrHub's own. What TMDB said stays here, in memory, for `candidate`, which the web UI calls to
 * show the person a name, and add_title calls to add by handle without telling the model the ids.
 * Anime come from AniList, whose data may reach a model.
 */

/** Fewer letters than this find too much to be useful, as in the title search. */
const shortest = 2;

/** Finds a title's library state by its ids, as the title search does. Make one per request. */
const libraryStates = (database: Database) => {
  const inLibrary = libraryIndex(database.titles.list());
  return (
    mediaType: MediaType,
    externalIds: ExternalIds,
  ): { state: LibraryState; titleId?: Title['id'] } => {
    const owned = inLibrary({ mediaType, externalIds });
    if (!owned) return { state: 'new' };
    const status = statusOf(database, owned);
    return { state: status === 'downloaded' ? 'owned' : 'wanted', titleId: owned.id };
  };
};

const candidateOf = (
  { handle, result }: StoredCandidate,
  state: ReturnType<ReturnType<typeof libraryStates>>,
): Candidate => ({
  handle,
  mediaType: result.mediaType,
  state: state.state,
  ...(state.titleId !== undefined && { titleId: state.titleId }),
});

const unreachable = (error: unknown): never => {
  if (error instanceof PluginError) fail(502, 'The metadata provider did not answer');
  throw error;
};

export default defineFeature(({ route, registry, database, config, log }) => {
  const store = new CandidateStore();

  route(discoveryRoutes.findCandidates).handle(async ({ body }) => {
    const search = splitYear(body.query);
    if (search.query.length < shortest) return { candidates: [] };
    const module = registry.mediaTypes.get(body.mediaType);
    if (!module) return fail(502, `There is no ${body.mediaType} module`);
    let found: MetadataTitle[];
    try {
      found = await module.metadata.search({ mediaType: body.mediaType, text: search.text });
    } catch (error) {
      log.warn(
        { mediaType: body.mediaType, reason: error instanceof Error ? error.message : error },
        'The candidate search has no results from this provider',
      );
      return unreachable(error);
    }
    const results = rank(search, [found.filter(({ mediaType }) => mediaType === body.mediaType)])
      .slice(0, body.limit)
      .map(resultMaker({ database, config }));
    const states = libraryStates(database);
    return {
      candidates: results.map((result) => {
        const stored = store.add({ ...result, mediaType: body.mediaType });
        return candidateOf(stored, states(result.mediaType, result.externalIds));
      }),
    };
  });

  route(discoveryRoutes.candidate).handle(({ params }) => {
    const stored = store.get(params.handle);
    if (!stored) return fail(404, 'No such candidate, or it has expired');
    const { result } = stored;
    return {
      ...candidateOf(stored, libraryStates(database)(result.mediaType, result.externalIds)),
      title: result.title,
      ...(result.year !== undefined && { year: result.year }),
      ...(result.posterUrl !== undefined && { posterUrl: result.posterUrl }),
      externalIds: result.externalIds,
      expiresAt: new Date(stored.expiresAt).toISOString(),
    };
  });

  route(discoveryRoutes.anime).handle(async ({ query }) => {
    const provider = registry.metadata.get('anilist');
    if (!canBrowseAniList(provider)) return fail(502, 'AniList is not set up');
    const browser: AniListBrowser = provider;
    const states = libraryStates(database);
    try {
      let like: { anilistId: string; name: string } | undefined;
      if (query.like !== undefined) {
        const [first] = await provider.search({ mediaType: 'anime', text: query.like });
        const anilistId = first?.externalIds.anilist;
        if (!first || anilistId === undefined) return { items: [] };
        like = { anilistId, name: first.title };
      }
      const found = await browser.browse({
        ...(query.search !== undefined && { search: query.search }),
        ...(like && { likeId: like.anilistId }),
        ...(query.genres && { genres: query.genres }),
        ...(query.tags && { tags: query.tags }),
        ...(query.formats && { formats: query.formats }),
        ...(query.yearFrom !== undefined && { yearFrom: query.yearFrom }),
        ...(query.yearTo !== undefined && { yearTo: query.yearTo }),
        ...(query.season !== undefined && { season: query.season }),
        ...(query.sort !== undefined && { sort: query.sort }),
        limit: query.limit,
      });
      const items = found.flatMap(({ title, genres }): AnimeSuggestion[] => {
        const anilistId = title.externalIds.anilist;
        if (anilistId === undefined || title.title.trim() === '') return [];
        const state = states('anime', title.externalIds);
        return [
          {
            anilistId,
            name: title.title,
            ...(title.year !== undefined && { year: title.year }),
            ...(title.format !== undefined && { format: title.format }),
            genres,
            state: state.state,
            ...(state.titleId !== undefined && { titleId: state.titleId }),
          },
        ];
      });
      return { ...(like && { like }), items };
    } catch (error) {
      return unreachable(error);
    }
  });
});
