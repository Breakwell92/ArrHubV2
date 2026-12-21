import type { LanguageCode, LanguageVerdict } from '@arrhub/contracts';
import type { ReleaseCase } from '@arrhub/contracts/testing';
import { z } from 'zod';
import { hasLanguage } from '../src/verdict/languages.js';

/** How far English-audio precision may fall below the baseline, in percentage points. */
export const allowedDropPoints = 2;

/**
 * The two questions the report asks of each verdict:
 *
 * - `englishAudio`: the release has English audio.
 * - `subtitlesOnly`: English subtitles but no English audio, the fallback for `english_preferred`.
 *   The engine says so only when it names some audio, none of it English.
 */
export type Measure = 'englishAudio' | 'subtitlesOnly';
export const measures: readonly Measure[] = ['englishAudio', 'subtitlesOnly'];
export type Group = 'all' | 'anime';
export const groups: readonly Group[] = ['all', 'anime'];

type Languages = Pick<LanguageVerdict, 'audioLanguages' | 'subtitleLanguages'>;
const english = (codes: readonly LanguageCode[]) => hasLanguage(codes, 'en');

/** What the golden label says, or undefined when it doesn't settle the question. */
export function truth(entry: ReleaseCase, measure: Measure): boolean | undefined {
  const actual = entry.language?.actual;
  if (!actual) return undefined;
  const { audio, subtitles, partial } = actual;
  if (measure === 'englishAudio') {
    if (audio === null) return undefined;
    if (english(audio)) return true;
    // A partial list names some of the audio, so English may still be there.
    return partial ? undefined : false;
  }
  if (audio !== null && english(audio)) return false;
  if (subtitles !== null && !english(subtitles)) return false;
  if (audio === null || subtitles === null || partial) return undefined;
  return true;
}

/** What the verdict says. No verdict says no to both. */
export function predicted(verdict: Languages | undefined, measure: Measure): boolean {
  if (!verdict) return false;
  const audio = verdict.audioLanguages;
  if (measure === 'englishAudio') return english(audio);
  return english(verdict.subtitleLanguages) && audio.length > 0 && !english(audio);
}

export const ScoreSchema = z.strictObject({
  /** Cases whose label settles the question. */
  cases: z.number().int().min(0),
  truePositives: z.number().int().min(0),
  falsePositives: z.number().int().min(0),
  falseNegatives: z.number().int().min(0),
  /** Null when there is nothing to divide by. */
  precision: z.number().min(0).max(1).nullable(),
  recall: z.number().min(0).max(1).nullable(),
});
export type Score = z.infer<typeof ScoreSchema>;

const GroupScoresSchema = z.strictObject({ all: ScoreSchema, anime: ScoreSchema });

export const ReportSchema = z.strictObject({
  englishAudio: GroupScoresSchema,
  subtitlesOnly: GroupScoresSchema,
});
export type Report = z.infer<typeof ReportSchema>;

/** `baseline.json`: a report with a note on how it was written. */
export const BaselineSchema = ReportSchema.extend({ about: z.string().optional() });

export interface Outcome {
  entry: ReleaseCase;
  verdict: Languages | undefined;
}

const ratio = (part: number, whole: number) =>
  whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000;

export function score(outcomes: readonly Outcome[], measure: Measure): Score {
  let cases = 0;
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  for (const { entry, verdict } of outcomes) {
    const expected = truth(entry, measure);
    if (expected === undefined) continue;
    cases += 1;
    const said = predicted(verdict, measure);
    if (said && expected) truePositives += 1;
    else if (said) falsePositives += 1;
    else if (expected) falseNegatives += 1;
  }
  return {
    cases,
    truePositives,
    falsePositives,
    falseNegatives,
    precision: ratio(truePositives, truePositives + falsePositives),
    recall: ratio(truePositives, truePositives + falseNegatives),
  };
}

const inGroup = (group: Group) => (outcome: Outcome) =>
  group === 'all' || outcome.entry.mediaType === group;

export function report(outcomes: readonly Outcome[]): Report {
  const scores = (measure: Measure) => ({
    all: score(outcomes.filter(inGroup('all')), measure),
    anime: score(outcomes.filter(inGroup('anime')), measure),
  });
  return { englishAudio: scores('englishAudio'), subtitlesOnly: scores('subtitlesOnly') };
}

export interface Comparison {
  ok: boolean;
  /** How many points English-audio precision fell, negative when it rose. Null when unknown. */
  dropPoints: number | null;
  message: string;
}

const points = (value: number) => Math.round(value * 10_000) / 100;

/** Fails when English-audio precision over all cases falls more than `allowedDropPoints`. */
export function compare(current: Report, baseline: Report): Comparison {
  const now = current.englishAudio.all.precision;
  const before = baseline.englishAudio.all.precision;
  if (before === null) {
    return { ok: true, dropPoints: null, message: 'The baseline has no English-audio precision.' };
  }
  if (now === null) {
    return {
      ok: false,
      dropPoints: null,
      message: 'The engine no longer says any release has English audio.',
    };
  }
  const dropPoints = points(before - now);
  const ok = dropPoints <= allowedDropPoints;
  const change =
    dropPoints > 0
      ? `fell ${dropPoints.toFixed(1)} points`
      : dropPoints < 0
        ? `rose ${(-dropPoints).toFixed(1)} points`
        : 'is unchanged';
  return {
    ok,
    dropPoints,
    message:
      `English-audio precision ${change}, from ${percent(before)} to ${percent(now)}` +
      (ok ? '.' : `, more than the ${String(allowedDropPoints)} points allowed.`),
  };
}

export const percent = (value: number | null) =>
  value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`;

function delta(now: number | null, before: number | null | undefined): string {
  if (now === null || before === null || before === undefined) return '';
  const change = points(now - before);
  if (change === 0) return ' (=)';
  return ` (${change > 0 ? '+' : '−'}${Math.abs(change).toFixed(1)})`;
}

const labels: Record<Measure, string> = {
  englishAudio: 'Has English audio',
  subtitlesOnly: 'Subtitles only',
};

export interface MarkdownInput {
  current: Report;
  baseline: Report | undefined;
  comparison: Comparison | undefined;
  outcomes: readonly Outcome[];
  /** Lines about the run, such as how often stage 4 was asked. */
  notes: readonly string[];
}

/** The report as markdown, for stdout, a file and the PR comment. */
export function markdown({
  current,
  baseline,
  comparison,
  outcomes,
  notes,
}: MarkdownInput): string {
  const rows = measures.flatMap((measure) =>
    groups.map((group) => {
      const now = current[measure][group];
      const before = baseline?.[measure][group];
      return (
        `| ${labels[measure]} | ${group} | ${String(now.cases)} ` +
        `| ${percent(now.precision)}${delta(now.precision, before?.precision)} ` +
        `| ${percent(now.recall)}${delta(now.recall, before?.recall)} ` +
        `| ${String(now.truePositives)} | ${String(now.falsePositives)} ` +
        `| ${String(now.falseNegatives)} |`
      );
    }),
  );
  const status = comparison
    ? `${comparison.ok ? 'Pass' : '**Fail**'}: ${comparison.message}`
    : 'No baseline to compare with.';
  const misses = measures.flatMap((measure) => missLines(measure, outcomes));
  while (misses.at(-1) === '') misses.pop();
  return [
    '## Language engine accuracy',
    '',
    status,
    '',
    '| Question | Media | Labelled | Precision | Recall | Right yes | Wrong yes | Missed |',
    '| -------- | ----- | -------: | --------: | -----: | --------: | --------: | -----: |',
    ...rows,
    '',
    'Changes against `baseline.json` are in points. Stages 1 to 3 run on the golden listings;',
    'stage 4 replays `recorded-verdicts.json`.',
    '',
    ...notes.map((note) => `- ${note}`),
    ...(misses.length > 0
      ? ['', '<details><summary>Wrong answers</summary>', '', ...misses, '', '</details>']
      : []),
    '',
  ].join('\n');
}

const list = (codes: readonly LanguageCode[] | null | undefined) =>
  codes === null || codes === undefined ? '?' : codes.length === 0 ? '-' : codes.join('+');

function missLines(measure: Measure, outcomes: readonly Outcome[]): string[] {
  const lines = outcomes.flatMap(({ entry, verdict }) => {
    const expected = truth(entry, measure);
    if (expected === undefined || expected === predicted(verdict, measure)) return [];
    const actual = entry.language?.actual;
    return [
      `- \`${entry.id}\` (${entry.mediaType}) said ${expected ? 'no' : 'yes'}: audio ` +
        `${list(verdict?.audioLanguages)}, subtitles ${list(verdict?.subtitleLanguages)}; ` +
        `truth audio ${list(actual?.audio)}, subtitles ${list(actual?.subtitles)}`,
    ];
  });
  return lines.length === 0 ? [] : [`**${labels[measure]}**`, '', ...lines, ''];
}
