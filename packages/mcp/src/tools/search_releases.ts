import { SearchTargetSchema, ShortlistIdSchema } from '@arrhub/contracts';
import type {
  IndexerSearch,
  PickedBy,
  RejectionCode,
  ReleaseId,
  Search,
  SearchRelease,
} from '@arrhub/contracts';
import { z } from 'zod';
import { defineTool, errorReply, jsonReply } from '../registry/tool.js';
import { compactVerdict, gigabytes, scrubText } from './explain_release.js';
import type { CompactVerdict } from './explain_release.js';

/*
 * TMDB: the search API gives the title only as its id, and this tool takes nothing from the
 * library. Each release is its name, the indexer's id and numbers (size, seeders), the score and
 * reasons the search gave, and the language verdict. The parsed release (whose `title` and
 * `alternativeTitles` only repeat the release name) and the indexer's links are left out. A wrong
 * title rejection names the titles in the release name, never the library's.
 */

const pollEveryMs = 500;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', stop, { once: true });
  });

interface ShortlistedRelease {
  id: ReleaseId;
  name: string;
  score: number;
  meets: boolean;
  quality?: string;
  gb?: number;
  seeds?: number;
  indexerId?: SearchRelease['indexerId'];
  match?: SearchRelease['languageMatch'];
  lang?: CompactVerdict;
  why: string[];
}

export interface SearchAnswer {
  searchId: Search['id'];
  titleId: Search['titleId'];
  done: boolean;
  indexers: {
    id: IndexerSearch['indexerId'];
    name: string;
    status: IndexerSearch['status'];
    error?: string;
  }[];
  pick?: { id: ReleaseId; by: PickedBy; why: string; conf?: number };
  shortlist: ShortlistedRelease[];
  rejected: {
    total: number;
    items: { id: ReleaseId; name?: string; code: RejectionCode; why: string }[];
  };
}

const maxReasons = 4;

/** A search, short enough for a small model. */
export const compactSearch = (search: Search, rejectedLimit: number): SearchAnswer => {
  const releases = new Map(search.releases.map((release) => [release.id, release]));
  return {
    searchId: search.id,
    titleId: search.titleId,
    done: search.status === 'done',
    indexers: search.indexers.map(({ indexerId, name, status, error }) => ({
      id: indexerId,
      name,
      status,
      ...(error !== undefined && { error: scrubText(error, [], 160) }),
    })),
    ...(search.pick && {
      pick: {
        id: search.pick.releaseId,
        by: search.pick.pickedBy,
        why: scrubText(search.pick.reason),
        ...(search.pick.confidence !== undefined && {
          conf: Math.round(search.pick.confidence * 100) / 100,
        }),
      },
    }),
    shortlist: search.entries.map((entry) => {
      const release = releases.get(entry.releaseId);
      const verdict = release?.verdict ?? entry.verdict;
      const size = entry.sizeBytes ?? release?.sizeBytes;
      const seeds = entry.seeders ?? release?.seeders;
      return {
        id: entry.releaseId,
        name: release?.releaseName ?? '(unknown)',
        score: Math.round(entry.score * 10) / 10,
        meets: entry.meetsRequirements,
        ...(entry.qualityName !== undefined && { quality: entry.qualityName }),
        ...(size !== undefined && { gb: gigabytes(size) }),
        ...(seeds !== undefined && { seeds }),
        ...(release && { indexerId: release.indexerId }),
        ...(release?.languageMatch !== undefined && { match: release.languageMatch }),
        ...(verdict && { lang: compactVerdict(verdict, 2) }),
        why: entry.reasons.slice(0, maxReasons).map((reason) => scrubText(reason, [], 160)),
      };
    }),
    rejected: {
      total: search.rejected.length,
      items: search.rejected.slice(0, rejectedLimit).map(({ releaseId, code, reason }) => {
        const name = releases.get(releaseId)?.releaseName;
        return {
          id: releaseId,
          ...(name !== undefined && { name }),
          code,
          why: scrubText(reason, [], 160),
        };
      }),
    },
  };
};

export default defineTool({
  name: 'search_releases',
  title: 'Search for releases',
  description:
    "Searches the indexers for a library title, by its id, and answers with V2's ranked " +
    'shortlist (score, language verdict, reasons), the release V2 would pick and why, and why the ' +
    'rest were rejected. Grabs nothing. If done is false, call again with the searchId for more. ' +
    'Use explain_release for every signal behind one release.',
  input: z.object({
    titleId: SearchTargetSchema.shape.titleId.optional().describe('Start a search for this title'),
    seasonId: SearchTargetSchema.shape.seasonId.describe('Only this season, as a pack'),
    episodeId: SearchTargetSchema.shape.episodeId.describe('Only this episode'),
    searchId: ShortlistIdSchema.optional().describe('Look at a search started earlier instead'),
    waitSeconds: z
      .number()
      .int()
      .min(0)
      .max(60)
      .default(20)
      .describe('How long to wait for the indexers to answer'),
    rejectedLimit: z.number().int().min(0).max(50).default(10),
  }),
  sources: ['release-names', 'indexers', 'arrhub'],
  annotations: { readOnlyHint: true, openWorldHint: true },
  run: async (input, { api, mcp }) => {
    const signal = mcp.mcpReq.signal;
    let search: Search;
    if (input.searchId !== undefined) {
      search = await api.search.get({ params: { searchId: input.searchId }, signal });
    } else if (input.titleId !== undefined) {
      search = await api.search.start({
        body: {
          titleId: input.titleId,
          ...(input.seasonId !== undefined && { seasonId: input.seasonId }),
          ...(input.episodeId !== undefined && { episodeId: input.episodeId }),
        },
        signal,
      });
    } else {
      return errorReply('Give a titleId to search, or the searchId of a search to look at.');
    }
    const until = Date.now() + input.waitSeconds * 1000;
    while (search.status !== 'done' && Date.now() < until) {
      await sleep(Math.min(pollEveryMs, until - Date.now()), signal);
      search = await api.search.get({ params: { searchId: search.id }, signal });
    }
    return jsonReply(compactSearch(search, input.rejectedLimit));
  },
});
