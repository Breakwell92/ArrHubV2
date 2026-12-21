import { HttpAiClient } from '@arrhub/ai';
import type {
  IndexerCapabilities,
  IndexerId,
  LanguageCode,
  LanguageSignal,
  LanguageStageContext,
  LanguageStageRelease,
  ReleaseId,
  ReleaseParser,
  TorrentFile,
} from '@arrhub/contracts';
import { loadReleaseCases, type ReleaseCase } from '@arrhub/contracts/testing';
import {
  animeReleaseParser,
  filmReleaseParser,
  gameReleaseParser,
  seriesReleaseParser,
} from '@arrhub/parser';
import { describe, it } from 'vitest';
import { defaultConfidenceThreshold } from '../../pipeline/pipeline.js';
import { disagreeingStages, mergeSignals } from '../../verdict/merge.js';
import { baseLanguage, hasLanguage } from '../../verdict/languages.js';
import { IndexerMetadataStage } from '../details/details-stage.js';
import { ReleaseNameStage } from '../name/name-stage.js';
import { AiJudgeStage } from './ai-stage.js';
import { promptVersion } from './prompt.js';

// Measures the AI judge on the golden cases that stages 1 and 2 leave unsure or get wrong. Run by
// hand only, as it calls a real model. CI never sets the variable, so it is skipped there:
//
//   ARRHUB_AI_MEASURE_URL=http://127.0.0.1:11434/v1 ARRHUB_AI_MEASURE_MODEL=arrhub-coder \
//     npx pnpm vitest run --project @arrhub/language ai-stage.measure
//
// Only release names, their parsed tokens, listing descriptions and file names reach the model.
const url = process.env.ARRHUB_AI_MEASURE_URL;
const model = process.env.ARRHUB_AI_MEASURE_MODEL ?? 'arrhub-coder';
const maxCases = 40;
const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);

const parsers: Record<ReleaseCase['mediaType'], ReleaseParser> = {
  film: filmReleaseParser,
  series: seriesReleaseParser,
  anime: animeReleaseParser,
  game: gameReleaseParser,
};

const toRelease = (entry: ReleaseCase): LanguageStageRelease => ({
  id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
  parsed: parsers[entry.mediaType].parse(entry.name),
  releaseName: entry.name,
  indexerId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as IndexerId,
  ...(entry.listing?.description && { detailsUrl: 'https://tracker.example/details/1' }),
  sizeBytes: 1,
  categories: entry.listing?.category ? [1] : [],
  attributes: {},
  createdAt: at,
});

const files = (entry: ReleaseCase): TorrentFile[] =>
  (entry.listing?.files ?? []).map(({ path, sizeBytes }, index) => ({
    path,
    sizeBytes,
    index,
    wanted: true,
  }));

/** Stage 2 reading the golden listing in place of a tracker. */
const detailsStage = (entry: ReleaseCase) =>
  new IndexerMetadataStage({
    minIntervalMs: 0,
    now,
    provider: () => ({
      getCapabilities: () =>
        Promise.resolve({
          categories: entry.listing?.category ? [{ id: 1, name: entry.listing.category }] : [],
          filmIds: [],
          episodeIds: [],
        } as unknown as IndexerCapabilities),
      fetchDetails: () =>
        Promise.resolve(JSON.stringify({ description: entry.listing?.description ?? '' })),
    }),
  });

const nameStage = new ReleaseNameStage({ now });

/** Stages 1 and 2, as the pipeline would run them before the judge. */
async function cheapStages(entry: ReleaseCase) {
  const release = toRelease(entry);
  const context: LanguageStageContext = {
    title: {
      mediaType: entry.mediaType,
      title: 'A title',
      ...(entry.originalLanguage && { originalLanguage: entry.originalLanguage }),
    },
    preference: 'english_preferred',
    signals: [],
    findings: {},
  };
  const signals: LanguageSignal[] = [];
  const first = await nameStage.evaluate(release, context);
  if (first?.signal) signals.push(first.signal);
  const second = await detailsStage(entry).evaluate(release, { ...context, signals });
  if (second?.signal) signals.push(second.signal);
  const findings = { ...second?.findings, files: files(entry) };
  return {
    release,
    context: { ...context, signals, findings },
    verdict: mergeSignals(signals, at),
  };
}

/** Right about the two questions preferences ask: English audio, and original audio. */
function rightForDecision(entry: ReleaseCase, audio: readonly LanguageCode[]): boolean {
  const truth = entry.language?.actual?.audio ?? [];
  const partial = entry.language?.actual?.partial === true;
  return ['en', entry.originalLanguage ?? 'ja']
    .map(baseLanguage)
    .every(
      (code) =>
        hasLanguage(audio, code) === hasLanguage(truth, code) ||
        (partial && !hasLanguage(truth, code)),
    );
}

interface Row {
  unsure: boolean;
  answered: boolean;
  right: boolean;
  beforeRight: boolean;
  line: string;
}

const percent = (part: number, whole: number) =>
  whole === 0 ? 'n/a' : `${((100 * part) / whole).toFixed(0)}%`;

describe.skipIf(!url)('AI judge accuracy on hard golden cases', () => {
  it(
    'is measured',
    async () => {
      const ai = new HttpAiClient({
        local: { protocol: 'openai', baseUrl: url ?? '', model },
        fallback: 'none',
        timeoutSeconds: 180,
      });
      const judge = new AiJudgeStage({ ai, now });
      const all = loadReleaseCases({ mediaType: ['film', 'series', 'anime'] }).filter(
        (entry) => entry.language?.actual?.audio != null,
      );

      const hard = [];
      for (const entry of all) {
        const cheap = await cheapStages(entry);
        const { verdict } = cheap;
        const unsure =
          !verdict ||
          verdict.audioLanguages.length === 0 ||
          verdict.confidence < defaultConfidenceThreshold ||
          disagreeingStages(verdict).length > 0;
        const right =
          verdict !== undefined &&
          verdict.audioLanguages.length > 0 &&
          rightForDecision(entry, verdict.audioLanguages);
        if (unsure || !right) hard.push({ entry, cheap, unsure, right });
      }
      // Cases stages 1 and 2 get wrong or can't answer first, then the merely unsure ones.
      hard.sort((a, b) => Number(a.right) - Number(b.right));
      const totals = `${String(hard.length)} hard of ${String(all.length)} labelled, ${String(
        hard.filter((item) => !item.right).length,
      )} of them wrong or unanswered by stages 1 and 2`;
      hard.splice(maxCases);

      const rows: Row[] = [];
      for (const { entry, cheap, unsure } of hard) {
        const started = Date.now();
        const signal = (await judge.evaluate(cheap.release, cheap.context))?.signal;
        const audio = signal?.audioLanguages ?? [];
        const before = cheap.verdict?.audioLanguages ?? [];
        rows.push({
          unsure,
          answered: audio.length > 0,
          right: audio.length > 0 && rightForDecision(entry, audio),
          beforeRight: before.length > 0 && rightForDecision(entry, before),
          line:
            `${entry.id} [${unsure ? 'unsure' : 'wrong'}] ${before.join('+') || '-'} -> ` +
            `${audio.join('+') || '-'} (truth ${(entry.language?.actual?.audio ?? []).join('+')}, ` +
            `${String(Date.now() - started)} ms) ${signal?.reasons[0] ?? ''}`,
        });
      }

      const summary = (label: string, subset: readonly Row[]) => {
        const answered = subset.filter((row) => row.answered).length;
        const right = subset.filter((row) => row.right).length;
        const before = subset.filter((row) => row.beforeRight).length;
        return (
          `${label}: ${String(subset.length)} cases, answered ${String(answered)}, right for the ` +
          `decision ${String(right)} (${percent(right, subset.length)} of all, ` +
          `${percent(right, answered)} of answered); stages 1 and 2 right ${String(before)}`
        );
      };
      console.info(
        [
          `Model ${model}, prompt ${promptVersion}; ${totals}`,
          summary('all hard cases', rows),
          summary(
            'unsure (the pipeline asks the judge)',
            rows.filter((row) => row.unsure),
          ),
          summary(
            'sure but wrong (not asked in practice)',
            rows.filter((row) => !row.unsure),
          ),
          ...rows.map((row) => row.line),
        ].join('\n'),
      );
    },
    60 * 60 * 1000,
  );
});
