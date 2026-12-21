import { ReleaseIdSchema, ShortlistIdSchema } from '@arrhub/contracts';
import type {
  LanguageSignal,
  LanguageStage,
  LanguageVerdict,
  ParsedRelease,
  PickedBy,
  RejectionCode,
  ReleaseId,
  SearchRelease,
} from '@arrhub/contracts';
import { z } from 'zod';
import { defineTool, errorReply, jsonReply } from '../registry/tool.js';

/*
 * TMDB: the answer is built from the search the release came from, never from the library title.
 * The release name, its parsed language words and group, the indexer id, the score and its reasons,
 * the rejection, the AI or rule pick's reason and the language signals all come from release names,
 * indexers, torrent file lists or ArrHub's own judging. The parsed release's `title`, `year` and
 * other names are left out: they repeat the release name, and a short title can look like
 * metadata. Evidence is cut short, and links and paths on this server are taken out.
 *
 * The helpers below are shared with search_releases and get_queue. They live in a tool file,
 * because the loader takes every other file in this folder for a tool.
 */

/** A language verdict, short enough for a small model. */
export interface CompactVerdict {
  audio: LanguageVerdict['audioLanguages'];
  subs: LanguageVerdict['subtitleLanguages'];
  conf: LanguageVerdict['confidence'];
  stage: LanguageStage;
  why: LanguageVerdict['reasons'];
}

const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

export const compactVerdict = (verdict: LanguageVerdict, maxReasons = 3): CompactVerdict => ({
  audio: verdict.audioLanguages,
  subs: verdict.subtitleLanguages,
  conf: round(verdict.confidence),
  stage: verdict.decidingStage,
  why: verdict.reasons.slice(0, maxReasons).map((reason) => scrubText(reason)),
});

export const gigabytes = (bytes: number) => round(bytes / 1024 ** 3);

const links = /\b(?:https?|magnet|ftp|udp):[^\s"'<>]+/gi;
const secrets = /\b(api[_-]?key|passkey|token|secret|password)\s*[=:]\s*[^\s&"'<>]+/gi;
// Paths can hold spaces, so each runs to the end of the line or a quote: better to take out too
// much than leave half a path. An absolute path needs at least two parts, such as /data/x.mkv. A
// torrent's own file list holds relative paths, which stay.
const windowsPaths = /\b[A-Za-z]:[\\/][^"'<>\n]*/g;
const uncPaths = /\\\\[^"'<>\n]+/g;
const unixPaths = /(^|[\s"'(=:,])\/[^\s"'<>/]+\/[^"'<>\n]*/g;

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Text that ArrHub wrote, such as an error, without links (which can hold indexer keys), keys,
 * paths on this server, or any of `hide`, such as the title's TMDB name. Cut to `max` characters.
 */
export const scrubText = (text: string, hide: readonly string[] = [], max = 300): string => {
  let clean = text
    .replaceAll(links, '[link]')
    .replaceAll(secrets, '$1=[hidden]')
    .replaceAll(windowsPaths, '[path]')
    .replaceAll(uncPaths, '[path]')
    .replaceAll(unixPaths, '$1[path]');
  for (const name of hide) {
    if (name.trim().length > 1) clean = clean.replaceAll(new RegExp(escape(name), 'gi'), '[title]');
  }
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

interface CompactSignal {
  stage: LanguageStage;
  audio: LanguageSignal['audioLanguages'];
  subs: LanguageSignal['subtitleLanguages'];
  conf: number;
  why: string[];
  ev?: string;
}

const compactSignal = ({
  stage,
  audioLanguages,
  subtitleLanguages,
  confidence,
  reasons,
  evidence,
}: LanguageSignal): CompactSignal => ({
  stage,
  audio: audioLanguages,
  subs: subtitleLanguages,
  conf: round(confidence),
  why: reasons.map((reason) => scrubText(reason)),
  ...(evidence !== undefined && { ev: scrubText(evidence, [], 400) }),
});

const sameLanguages = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((code) => right.includes(code));

/** Stages whose audio languages differ from the verdict's. */
const disagreeing = (verdict: LanguageVerdict): LanguageStage[] =>
  verdict.signals
    .filter((signal) => !sameLanguages(signal.audioLanguages, verdict.audioLanguages))
    .map((signal) => signal.stage);

/** What the parser read from the release name, without the names in it. */
const parsedFacts = (parsed: ParsedRelease) => ({
  ...(parsed.releaseGroup !== undefined && { group: parsed.releaseGroup }),
  ...(parsed.resolution !== undefined && { res: parsed.resolution }),
  ...(parsed.source !== undefined && { source: parsed.source }),
  ...(parsed.codec !== undefined && { codec: parsed.codec }),
  ...(parsed.seasons.length > 0 && { seasons: parsed.seasons }),
  ...(parsed.episodes.length > 0 && { episodes: parsed.episodes }),
  ...(parsed.languageTokens.length > 0 && { langWords: parsed.languageTokens }),
  audio: parsed.audioLanguages,
  subs: parsed.subtitleLanguages,
});

export interface ReleaseExplanation {
  searchId: string;
  id: ReleaseId;
  name: string;
  indexerId: SearchRelease['indexerId'];
  gb: number;
  seeds?: number;
  parsed: ReturnType<typeof parsedFacts>;
  shortlisted?: { rank: number; score: number; meets: boolean; quality?: string; why: string[] };
  rejected?: { code: RejectionCode; why: string };
  picked?: { by: PickedBy; why: string };
  match?: SearchRelease['languageMatch'];
  verdict?: CompactVerdict;
  signals: CompactSignal[];
  disagree?: LanguageStage[];
  notes?: string[];
}

export default defineTool({
  name: 'explain_release',
  title: 'Explain a release',
  description:
    'Every signal behind one release of a search: what its name says, the language verdict and ' +
    "each stage's finding, its score and reasons, or why it was rejected. Takes the searchId and " +
    'release id that search_releases gave. Changes nothing.',
  input: z.object({
    searchId: ShortlistIdSchema.describe('The search the release came from'),
    releaseId: ReleaseIdSchema,
    fileList: z
      .boolean()
      .default(false)
      .describe("Also look inside the torrent's file list. Not available yet"),
  }),
  sources: ['release-names', 'indexers', 'files', 'arrhub'],
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async ({ searchId, releaseId, fileList }, { api, mcp }) => {
    const search = await api.search.get({
      params: { searchId },
      signal: mcp.mcpReq.signal,
    });
    const release = search.releases.find(({ id }) => id === releaseId);
    if (!release) return errorReply('That release is not in that search. Search again.');
    const rank = search.entries.findIndex((entry) => entry.releaseId === releaseId);
    const entry = search.entries[rank];
    const rejected = search.rejected.find((item) => item.releaseId === releaseId);
    const verdict = release.verdict ?? entry?.verdict;
    const differ = verdict ? disagreeing(verdict) : [];
    const notes: string[] = [];
    if (!verdict) notes.push('Its language has not been judged yet.');
    if (fileList && !verdict?.signals.some(({ stage }) => stage === 'file_list')) {
      notes.push(
        'The file list can only be checked when grabbing for now, so this is the stored verdict.',
      );
    }
    const answer: ReleaseExplanation = {
      searchId,
      id: release.id,
      name: release.releaseName,
      indexerId: release.indexerId,
      gb: gigabytes(release.sizeBytes),
      ...(release.seeders !== undefined && { seeds: release.seeders }),
      parsed: parsedFacts(release.parsed),
      ...(entry && {
        shortlisted: {
          rank: rank + 1,
          score: round(entry.score, 1),
          meets: entry.meetsRequirements,
          ...(entry.qualityName !== undefined && { quality: entry.qualityName }),
          why: entry.reasons.map((reason) => scrubText(reason)),
        },
      }),
      ...(rejected && { rejected: { code: rejected.code, why: scrubText(rejected.reason) } }),
      ...(search.pick?.releaseId === releaseId && {
        picked: { by: search.pick.pickedBy, why: scrubText(search.pick.reason) },
      }),
      ...(release.languageMatch !== undefined && { match: release.languageMatch }),
      ...(verdict && { verdict: compactVerdict(verdict, 10) }),
      signals: verdict?.signals.map(compactSignal) ?? [],
      ...(differ.length > 0 && { disagree: differ }),
      ...(notes.length > 0 && { notes }),
    };
    return jsonReply(answer);
  },
});
