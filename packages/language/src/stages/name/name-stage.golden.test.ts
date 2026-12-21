import type {
  IndexerId,
  LanguageCode,
  LanguageStageContext,
  LanguageStageRelease,
  ReleaseId,
  ReleaseParser,
} from '@arrhub/contracts';
import { loadReleaseCases, type ReleaseCase } from '@arrhub/contracts/testing';
import {
  animeReleaseParser,
  filmReleaseParser,
  gameReleaseParser,
  seriesReleaseParser,
} from '@arrhub/parser';
import { expect, it } from 'vitest';
import { baseLanguage, hasLanguage } from '../../verdict/languages.js';
import { ReleaseNameStage } from './name-stage.js';

// Measured on the golden names whose listing settles the real audio (`language.actual.audio`).
//
// - A name "has a clue" when its golden label names an audio language or makes a claim.
// - "Unsure" means the stage gave no audio: no signal, or subtitles only. Later stages decide those.
// - "Right for the decision" means the stage is right about the two questions preferences ask:
//   is there English audio, and is there audio in the original language.
// - "Exact" means the same set of audio languages, ignoring regions. Where the listing names only
//   some of the audio (`partial`), every one it names must be there.
const TARGET = 0.9;

const parsers: Record<ReleaseCase['mediaType'], ReleaseParser> = {
  film: filmReleaseParser,
  series: seriesReleaseParser,
  anime: animeReleaseParser,
  game: gameReleaseParser,
};

const stage = new ReleaseNameStage({ now: () => new Date('2026-12-21T10:00:00Z') });

async function judge(entry: ReleaseCase) {
  const release = {
    id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
    parsed: parsers[entry.mediaType].parse(entry.name),
    releaseName: entry.name,
    indexerId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as IndexerId,
    sizeBytes: 1,
    categories: [],
    attributes: {},
    createdAt: '2026-12-21T10:00:00Z',
  } as LanguageStageRelease;
  const context: LanguageStageContext = {
    title: {
      mediaType: entry.mediaType,
      title: 'A title',
      ...(entry.originalLanguage && { originalLanguage: entry.originalLanguage }),
    },
    preference: 'any',
    signals: [],
    findings: {},
  };
  return (await stage.evaluate(release, context))?.signal;
}

interface Outcome {
  entry: ReleaseCase;
  clue: boolean;
  audio: readonly LanguageCode[];
  exact: boolean;
  decision: boolean;
}

function score(entry: ReleaseCase, audio: readonly LanguageCode[]): Outcome {
  const actual = entry.language?.actual;
  const truth = actual?.audio ?? [];
  const partial = actual?.partial === true;
  const name = entry.language?.name;
  const clue = name !== undefined && (name.audio !== null || name.claims.length > 0);
  const covers = truth.every((code) => hasLanguage(audio, code));
  const exact = covers && (partial || audio.every((code) => hasLanguage(truth, code)));
  const asked = ['en', entry.originalLanguage ?? 'ja'].map(baseLanguage);
  // Where the listing is partial, a language it leaves out may still be there.
  const decision = asked.every(
    (code) =>
      hasLanguage(audio, code) === hasLanguage(truth, code) ||
      (partial && !hasLanguage(truth, code)),
  );
  return { entry, clue, audio, exact, decision };
}

const percent = (part: number, whole: number) =>
  whole === 0 ? 'n/a' : `${((100 * part) / whole).toFixed(1)}%`;

function report(label: string, outcomes: readonly Outcome[]) {
  const sure = outcomes.filter((outcome) => outcome.audio.length > 0);
  const right = sure.filter((outcome) => outcome.decision).length;
  const exact = sure.filter((outcome) => outcome.exact).length;
  console.info(
    `${label}: ${String(outcomes.length)} names, ${String(sure.length)} answered ` +
      `(${percent(sure.length, outcomes.length)}), right for the decision ` +
      `${percent(right, sure.length)}, exact ${percent(exact, sure.length)}`,
  );
  return { sure, right: right / Math.max(1, sure.length) };
}

it(`is right for the decision on at least ${String(TARGET * 100)}% of answered names with a clue`, async () => {
  const cases = loadReleaseCases({ mediaType: ['film', 'series', 'anime'] }).filter(
    (entry) => entry.language?.actual?.audio != null,
  );
  const outcomes = await Promise.all(
    cases.map(async (entry) => score(entry, (await judge(entry))?.audioLanguages ?? [])),
  );
  const withClue = outcomes.filter((outcome) => outcome.clue);
  const { right, sure } = report('names with a language clue', withClue);
  report(
    'names without one',
    outcomes.filter((outcome) => !outcome.clue),
  );
  report('all', outcomes);

  const wrong = sure
    .filter((outcome) => !outcome.decision)
    .map(({ entry, audio }) => `${entry.id}: ${audio.join('+')} for ${entry.name}`);
  if (wrong.length > 0) console.info(`Wrong:\n${wrong.join('\n')}`);
  expect(right).toBeGreaterThanOrEqual(TARGET);
  // Most names with a clue get an answer.
  expect(sure.length / withClue.length).toBeGreaterThanOrEqual(0.8);
});
