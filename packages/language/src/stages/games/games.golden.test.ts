import type {
  IndexerId,
  LanguageCode,
  LanguageSignal,
  LanguageStageRelease,
  ReleaseId,
} from '@arrhub/contracts';
import { loadReleaseCases, type ReleaseCase } from '@arrhub/contracts/testing';
import { gameReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { judgeCases } from '../../../eval/harness.js';
import { predicted, truth } from '../../../eval/metrics.js';
import { defaultConfidenceThreshold } from '../../pipeline/pipeline.js';
import { hasLanguage } from '../../verdict/languages.js';
import { ReleaseNameStage } from '../name/name-stage.js';

// Measured on the games section of the golden set, fixtures/releases/games.jsonl. Every case is
// invented after real naming habits, and its listing settles the languages.
//
// - "Confident" means at or above the default threshold, so the release is grabbed or skipped on
//   stage 1 alone. Those must be right about English, the question `english_required` asks.
// - Below it, later stages and the AI judge decide, so the name only needs to point the right way.

const cases = loadReleaseCases({ mediaType: 'game' });
const settled = cases.filter((entry) => entry.language?.actual?.audio != null);

const stage = new ReleaseNameStage({ now: () => new Date('2026-12-21T10:00:00Z') });

async function readName(entry: ReleaseCase): Promise<LanguageSignal | undefined> {
  const release = {
    id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
    parsed: gameReleaseParser.parse(entry.name),
    releaseName: entry.name,
    indexerId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as IndexerId,
    sizeBytes: 1,
    categories: [],
    attributes: {},
    createdAt: '2026-12-21T10:00:00Z',
  } as LanguageStageRelease;
  const result = await stage.evaluate(release, {
    title: { mediaType: 'game', title: 'A game' },
    preference: 'english_required',
    signals: [],
    findings: {},
  });
  return result?.signal;
}

/** Whether the audio is right about English, as far as the label settles it. */
function rightAboutEnglish(entry: ReleaseCase, audio: readonly LanguageCode[]): boolean {
  const actual = entry.language?.actual;
  const english = hasLanguage(actual?.audio ?? [], 'en');
  // A partial list without English doesn't say there is none.
  if (!english && actual?.partial) return true;
  return hasLanguage(audio, 'en') === english;
}

const percent = (part: number, whole: number) =>
  whole === 0 ? 'n/a' : `${((100 * part) / whole).toFixed(1)}%`;

describe('the games golden set', () => {
  it('has a games section, with Japanese-only and multi-language releases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(80);
    expect(settled.length).toBeGreaterThanOrEqual(80);
    expect(loadReleaseCases({ mediaType: 'game', tag: 'japan' }).length).toBeGreaterThanOrEqual(15);
    expect(
      loadReleaseCases({ mediaType: 'game', tag: 'multi_count' }).length,
    ).toBeGreaterThanOrEqual(15);
    expect(cases.every((entry) => entry.source.kind === 'invented')).toBe(true);
  });

  it('labels the group the parser finds, which the group habits rest on', () => {
    const wrong = cases
      .filter((entry) => entry.expected.releaseGroup !== undefined)
      .filter(
        (entry) => gameReleaseParser.parse(entry.name).releaseGroup !== entry.expected.releaseGroup,
      )
      .map((entry) => entry.id);
    expect(wrong).toEqual([]);
  });
});

describe('stage 1 on game names', () => {
  it('is right about English whenever it is confident, and on 90% of its answers', async () => {
    const outcomes = await Promise.all(
      settled.map(async (entry) => ({ entry, signal: await readName(entry) })),
    );
    const answered = outcomes.filter(({ signal }) => (signal?.audioLanguages.length ?? 0) > 0);
    const confident = answered.filter(
      ({ signal }) => (signal?.confidence ?? 0) >= defaultConfidenceThreshold,
    );
    const right = (list: typeof answered) =>
      list.filter(({ entry, signal }) => rightAboutEnglish(entry, signal?.audioLanguages ?? []));
    const wrong = answered
      .filter((outcome) => !right([outcome]).length)
      .map(
        ({ entry, signal }) =>
          `${entry.id}: ${signal?.audioLanguages.join('+') ?? ''} at ${String(signal?.confidence)} for ${entry.name}`,
      );
    console.info(
      `games, stage 1: ${String(settled.length)} names, ${String(answered.length)} answered ` +
        `(${percent(answered.length, settled.length)}), ${String(confident.length)} confident; ` +
        `right about English on ${percent(right(answered).length, answered.length)} of answers ` +
        `and ${percent(right(confident).length, confident.length)} of confident ones`,
    );
    if (wrong.length > 0) console.info(`Wrong about English:\n${wrong.join('\n')}`);

    expect(answered.length / settled.length).toBeGreaterThanOrEqual(0.9);
    expect(right(confident)).toHaveLength(confident.length);
    expect(right(answered).length / answered.length).toBeGreaterThanOrEqual(0.9);
  });

  it('never says a Japanese-only release has English', async () => {
    const japanese = settled.filter(
      (entry) =>
        entry.tags.includes('no_english_audio') && entry.language?.actual?.audio?.join() === 'ja',
    );
    expect(japanese.length).toBeGreaterThanOrEqual(8);
    for (const entry of japanese) {
      const signal = await readName(entry);
      expect(hasLanguage(signal?.audioLanguages ?? [], 'en'), entry.name).toBe(false);
    }
  });
});

describe('stages 1 to 3 on game names', () => {
  it('finds English audio with at least 95% precision and recall', async () => {
    const outcomes = await judgeCases(settled);
    let truePositives = 0;
    let falsePositives = 0;
    let falseNegatives = 0;
    const wrong: string[] = [];
    for (const { entry, verdict } of outcomes) {
      const real = truth(entry, 'englishAudio');
      if (real === undefined) continue;
      const said = predicted(verdict, 'englishAudio');
      if (said && real) truePositives += 1;
      if (said && !real) falsePositives += 1;
      if (!said && real) falseNegatives += 1;
      if (said !== real) {
        wrong.push(
          `${entry.id}: ${verdict?.audioLanguages.join('+') ?? 'nothing'} for ${entry.name}`,
        );
      }
    }
    const precision = truePositives / (truePositives + falsePositives);
    const recall = truePositives / (truePositives + falseNegatives);
    console.info(
      `games, stages 1 to 3: English audio precision ${percent(truePositives, truePositives + falsePositives)}, ` +
        `recall ${percent(truePositives, truePositives + falseNegatives)}`,
    );
    if (wrong.length > 0) console.info(`Wrong:\n${wrong.join('\n')}`);
    expect(precision).toBeGreaterThanOrEqual(0.95);
    expect(recall).toBeGreaterThanOrEqual(0.95);
  });
});
