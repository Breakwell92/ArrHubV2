import { describe, expect, it } from 'vitest';
import { dualAudio, unsure } from './fixtures';
import {
  describeLanguages,
  describeVerdict,
  formatConfidence,
  stageSignals,
  verdictKind,
} from './verdict';

const languages = (audio: string[], subtitles: string[] = [], confidence = 0.9) =>
  ({ audioLanguages: audio, subtitleLanguages: subtitles, confidence }) as Parameters<
    typeof verdictKind
  >[0];

describe('verdictKind', () => {
  it.each([
    [['en'], [], 'english'],
    [['en-US'], [], 'english'],
    [['en', 'ja'], ['en'], 'dual'],
    [['ja'], ['en'], 'subtitles'],
    [['ja'], [], 'original'],
    [['ja'], ['fr'], 'original'],
    [[], ['en'], 'unsure'],
  ])('reads audio %j and subtitles %j as %s', (audio, subtitles, kind) => {
    expect(verdictKind(languages(audio, subtitles))).toBe(kind);
  });

  it('is unsure below the threshold, whatever the languages', () => {
    expect(verdictKind(languages(['en'], [], 0.79))).toBe('unsure');
    expect(verdictKind(languages(['en'], [], 0.8))).toBe('english');
    expect(verdictKind(languages(['en'], [], 0.6), 0.5)).toBe('english');
  });
});

it('describes the languages and the verdict in words', () => {
  expect(formatConfidence(0.944)).toBe('94%');
  expect(describeLanguages(languages(['en', 'ja'], ['en']))).toBe(
    'English and Japanese audio, English subtitles',
  );
  expect(describeLanguages(languages([], []))).toBe('Audio unknown, no subtitles found');
  expect(describeVerdict(dualAudio, 'match')).toBe(
    'Dual audio, 94% sure. English and Japanese audio, English subtitles. What you want',
  );
  expect(describeVerdict(unsure)).toBe('Unsure, 62% sure. Japanese audio, English subtitles');
});

it('lists all five stages in order, with their signals and the one that decided', () => {
  const rows = stageSignals(unsure);
  expect(rows.map((row) => row.label)).toEqual([
    'Name tokens',
    'Details page',
    'File list',
    'AI verdict',
    'Post-download check',
  ]);
  expect(rows.map((row) => row.signals.length)).toEqual([1, 0, 1, 1, 0]);
  expect(rows.filter((row) => row.decided).map((row) => row.stage)).toEqual(['ai_judge']);
});
