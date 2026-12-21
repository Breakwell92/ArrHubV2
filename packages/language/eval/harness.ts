import { IndexerIdSchema, InfoHashSchema, LanguageSignalSchema } from '@arrhub/contracts';
import type {
  IndexerCapabilities,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
  LanguageVerdict,
  ReleaseId,
  ReleaseParser,
} from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import type { ReleaseCase } from '@arrhub/contracts/testing';
import {
  animeReleaseParser,
  filmReleaseParser,
  gameReleaseParser,
  seriesReleaseParser,
} from '@arrhub/parser';
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { LanguagePipeline, type VerdictStore } from '../src/pipeline/pipeline.js';
import { IndexerMetadataStage } from '../src/stages/details/details-stage.js';
import { TorrentFileListStage } from '../src/stages/filelist/filelist-stage.js';
import { ReleaseNameStage } from '../src/stages/name/name-stage.js';

// Runs stages 1 to 3 of the language engine over the golden release cases, with the golden
// listing standing in for the tracker and the download client. Stage 4 replays verdicts recorded
// from a model, so no model is called here.

const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);
const indexerId = IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01');

const parsers: Record<ReleaseCase['mediaType'], ReleaseParser> = {
  film: filmReleaseParser,
  series: seriesReleaseParser,
  anime: animeReleaseParser,
  game: gameReleaseParser,
};

/** What the AI judge said about one case: its signal without stage and time, or null for nothing. */
export const RecordedVerdictSchema = LanguageSignalSchema.omit({
  stage: true,
  checkedAt: true,
}).nullable();
export type RecordedVerdict = z.infer<typeof RecordedVerdictSchema>;

export const RecordedVerdictsSchema = z.strictObject({
  /** The model and prompt the verdicts came from. Absent while nothing is recorded. */
  model: z.string().min(1).optional(),
  promptVersion: z.string().min(1).optional(),
  recordedAt: z.string().min(1).optional(),
  /** By golden case id. A case missing here was not recorded, so the judge says nothing. */
  verdicts: z.record(z.string(), RecordedVerdictSchema),
});
export type RecordedVerdicts = z.infer<typeof RecordedVerdictsSchema>;

export const recordedVerdictsPath = new URL('recorded-verdicts.json', import.meta.url);

export function readRecordedVerdicts(path: URL | string = recordedVerdictsPath): RecordedVerdicts {
  return RecordedVerdictsSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export function writeRecordedVerdicts(
  recorded: RecordedVerdicts,
  path: URL | string = recordedVerdictsPath,
): void {
  const verdicts = Object.fromEntries(
    Object.entries(recorded.verdicts).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(path, `${JSON.stringify({ ...recorded, verdicts }, null, 2)}\n`);
}

/** The cases the engine can be judged on: those whose listing settles audio or subtitles. */
export const judgeable = (cases: readonly ReleaseCase[]): ReleaseCase[] =>
  cases.filter((entry) => entry.language?.actual !== undefined);

/** Ids for the n-th case, the same on every run. */
const releaseId = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}` as ReleaseId;
const infoHash = (n: number) => InfoHashSchema.parse(n.toString(16).padStart(40, '0'));

/** Stage 4, answering from what a model said when it was recorded. */
export class ReplayJudgeStage implements LanguageStagePlugin {
  readonly id = 'ai_judge' as const;
  readonly costTier = 3;
  /** Case ids the pipeline asked the judge about, recorded or not. */
  readonly asked: string[] = [];
  readonly #recorded: RecordedVerdicts;
  readonly #caseIds: ReadonlyMap<ReleaseId, string>;

  constructor(recorded: RecordedVerdicts, caseIds: ReadonlyMap<ReleaseId, string>) {
    this.#recorded = recorded;
    this.#caseIds = caseIds;
  }

  evaluate(release: LanguageStageRelease): Promise<LanguageStageResult | undefined> {
    const id = this.#caseIds.get(release.id);
    if (id === undefined) return Promise.resolve(undefined);
    this.asked.push(id);
    const verdict = this.#recorded.verdicts[id];
    if (!verdict) return Promise.resolve(undefined);
    const signal = LanguageSignalSchema.parse({ ...verdict, stage: this.id, checkedAt: at });
    return Promise.resolve({ signal });
  }
}

/** Wraps a real judge and keeps what it says, by case id, for `recorded-verdicts.json`. */
export class RecordingJudgeStage implements LanguageStagePlugin {
  readonly id = 'ai_judge' as const;
  readonly costTier = 3;
  readonly verdicts: Record<string, RecordedVerdict> = {};
  readonly #judge: LanguageStagePlugin;
  readonly #caseIds: ReadonlyMap<ReleaseId, string>;

  constructor(judge: LanguageStagePlugin, caseIds: ReadonlyMap<ReleaseId, string>) {
    this.#judge = judge;
    this.#caseIds = caseIds;
  }

  async evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
  ): Promise<LanguageStageResult | undefined> {
    // A judge that throws, such as an unreachable model, leaves the case unrecorded.
    const result = await this.#judge.evaluate(release, context);
    const id = this.#caseIds.get(release.id);
    if (id !== undefined) {
      const signal = result?.signal;
      this.verdicts[id] = signal
        ? RecordedVerdictSchema.parse({
            audioLanguages: signal.audioLanguages,
            subtitleLanguages: signal.subtitleLanguages,
            confidence: signal.confidence,
            reasons: signal.reasons,
            ...(signal.evidence !== undefined && { evidence: signal.evidence }),
          })
        : null;
    }
    return result;
  }
}

export interface CaseVerdict {
  entry: ReleaseCase;
  /** Undefined when no stage could say anything. */
  verdict: LanguageVerdict | undefined;
}

/** The release as a search would find it: the golden name, parsed, from one fake indexer. */
function toRelease(
  entry: ReleaseCase,
  n: number,
  categoryIds: ReadonlyMap<string, number>,
): LanguageStageRelease {
  const category = entry.listing?.category;
  return {
    id: releaseId(n),
    parsed: parsers[entry.mediaType].parse(entry.name),
    releaseName: entry.name,
    indexerId,
    ...(entry.listing?.description && {
      detailsUrl: `https://tracker.example/details/${entry.id}`,
    }),
    sizeBytes: 1,
    categories: category === undefined ? [] : [categoryIds.get(category) ?? 0],
    attributes: {},
    createdAt: at,
  };
}

/**
 * Judges every case with the real pipeline and stages 1 to 3. `judge` is stage 4, built from the
 * map of release ids to case ids; leave it out and stage 4 is not run at all.
 */
export async function judgeCases(
  cases: readonly ReleaseCase[],
  judge?: (caseIds: ReadonlyMap<ReleaseId, string>) => LanguageStagePlugin,
): Promise<CaseVerdict[]> {
  const categoryNames = [
    ...new Set(cases.flatMap((entry) => entry.listing?.category ?? [])),
  ].sort();
  const categoryIds = new Map(categoryNames.map((name, n) => [name, n + 1]));
  const releases = cases.map((entry, n) => ({
    entry,
    n,
    release: toRelease(entry, n, categoryIds),
  }));
  const byRelease = new Map(releases.map((item) => [item.release.id, item]));
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const caseIds = new Map(releases.map(({ release, entry }) => [release.id, entry.id]));

  // Stage 2 reads the golden listing's category and description in place of the tracker.
  const details = new IndexerMetadataStage({
    minIntervalMs: 0,
    now,
    provider: () => ({
      getCapabilities: () =>
        Promise.resolve({
          categories: categoryNames.map((name, n) => ({ id: n + 1, name })),
          filmIds: [],
          episodeIds: [],
        } as unknown as IndexerCapabilities),
      fetchDetails: (url) => {
        const entry = byId.get(url.slice(url.lastIndexOf('/') + 1));
        return Promise.resolve(JSON.stringify({ description: entry?.listing?.description ?? '' }));
      },
    }),
  });

  // Stage 3 reads the golden file list from a fake download client.
  const client = new FakeDownloadClient();
  const fileList = new TorrentFileListStage({
    client: () => client,
    torrent: (release) => {
      const item = byRelease.get(release.id);
      const files = item?.entry.listing?.files;
      if (!item || !files) return Promise.resolve(undefined);
      const hash = infoHash(item.n + 1);
      client.setFiles(hash, files);
      return Promise.resolve({ kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` });
    },
    pollMs: 0,
    now,
  });

  const verdicts = new Map<ReleaseId, LanguageVerdict>();
  const store: VerdictStore = {
    getVerdict: (id) => verdicts.get(id),
    saveVerdict: (id, verdict) => (verdicts.set(id, verdict), true),
  };
  const stages: LanguageStagePlugin[] = [new ReleaseNameStage({ now }), details, fileList];
  if (judge) stages.push(judge(caseIds));
  const pipeline = new LanguagePipeline({ stages, store, now });

  const results: CaseVerdict[] = [];
  for (const { entry, release } of releases) {
    const verdict = await pipeline.judge(release, {
      title: {
        mediaType: entry.mediaType,
        title: 'A title',
        ...(entry.originalLanguage && { originalLanguage: entry.originalLanguage }),
      },
      preference: 'english_preferred',
    });
    results.push({ entry, verdict });
  }
  return results;
}
