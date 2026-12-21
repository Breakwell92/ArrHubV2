import type { LanguageCode } from '@arrhub/contracts';
import type { ReleaseCase } from '@arrhub/contracts/testing';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BaselineSchema,
  compare,
  markdown,
  predicted,
  report,
  score,
  truth,
  type Outcome,
  type Report,
} from './metrics.js';

let count = 0;
function entry(
  audio: string[] | null,
  subtitles: string[] | null,
  options: { partial?: true; mediaType?: ReleaseCase['mediaType'] } = {},
): ReleaseCase {
  count += 1;
  const actual = {
    audio,
    subtitles,
    basis: ['description'],
    evidence: 'test',
    ...(options.partial && { partial: true }),
  };
  return {
    id: `case-${String(count)}`,
    mediaType: options.mediaType ?? 'anime',
    name: 'A name',
    expected: {},
    language: { name: { audio: null, subtitles: null, claims: [] }, actual },
    tags: [],
    source: {
      kind: 'listing',
      site: 'nyaa',
      url: 'https://nyaa.example/1',
      retrieved: '2026-12-20',
    },
  } as ReleaseCase;
}

const said = (audio: string[], subtitles: string[] = []) => ({
  audioLanguages: audio as LanguageCode[],
  subtitleLanguages: subtitles as LanguageCode[],
});

describe('truth', () => {
  it('says whether there is English audio, when the label settles it', () => {
    expect(truth(entry(['ja', 'en-US'], null), 'englishAudio')).toBe(true);
    expect(truth(entry(['ja'], null), 'englishAudio')).toBe(false);
    expect(truth(entry(['ja'], null, { partial: true }), 'englishAudio')).toBeUndefined();
    expect(truth(entry(null, ['en']), 'englishAudio')).toBeUndefined();
  });

  it('says whether there are English subtitles and no English audio', () => {
    expect(truth(entry(['ja'], ['en']), 'subtitlesOnly')).toBe(true);
    expect(truth(entry(['ja', 'en'], ['en']), 'subtitlesOnly')).toBe(false);
    expect(truth(entry(null, ['fr']), 'subtitlesOnly')).toBe(false);
    expect(truth(entry(['ja'], []), 'subtitlesOnly')).toBe(false);
    expect(truth(entry(['ja'], null), 'subtitlesOnly')).toBeUndefined();
    expect(truth(entry(null, ['en']), 'subtitlesOnly')).toBeUndefined();
    expect(truth(entry(['ja'], ['en'], { partial: true }), 'subtitlesOnly')).toBeUndefined();
  });
});

describe('predicted', () => {
  it('reads the verdict, and says no without one', () => {
    expect(predicted(said(['en']), 'englishAudio')).toBe(true);
    expect(predicted(undefined, 'englishAudio')).toBe(false);
    expect(predicted(said(['ja'], ['en']), 'subtitlesOnly')).toBe(true);
    expect(predicted(said(['ja', 'en'], ['en']), 'subtitlesOnly')).toBe(false);
    // Subtitles alone, with no audio named, don't say the audio isn't English.
    expect(predicted(said([], ['en']), 'subtitlesOnly')).toBe(false);
  });
});

describe('score', () => {
  it('counts precision and recall over the cases the label settles', () => {
    const outcomes: Outcome[] = [
      { entry: entry(['en'], null), verdict: said(['en']) },
      { entry: entry(['en'], null), verdict: undefined },
      { entry: entry(['ja'], null), verdict: said(['en']) },
      { entry: entry(['ja'], null), verdict: said(['ja']) },
      { entry: entry(['ja'], null, { partial: true }), verdict: said(['en']) },
    ];
    expect(score(outcomes, 'englishAudio')).toEqual({
      cases: 4,
      truePositives: 1,
      falsePositives: 1,
      falseNegatives: 1,
      precision: 0.5,
      recall: 0.5,
    });
  });

  it('has no precision when nothing was said yes to', () => {
    const outcomes = [{ entry: entry(['en'], null), verdict: undefined }];
    expect(score(outcomes, 'englishAudio')).toMatchObject({ precision: null, recall: 0 });
  });

  it('reports all cases and anime apart', () => {
    const outcomes: Outcome[] = [
      { entry: entry(['en'], null, { mediaType: 'film' }), verdict: said(['en']) },
      { entry: entry(['en'], null), verdict: said(['ja']) },
    ];
    const result = report(outcomes);
    expect(result.englishAudio.all).toMatchObject({ cases: 2, recall: 0.5 });
    expect(result.englishAudio.anime).toMatchObject({ cases: 1, recall: 0 });
  });
});

function withPrecision(precision: number | null): Report {
  const base = { cases: 10, truePositives: 0, falsePositives: 0, falseNegatives: 0, recall: 1 };
  const one = { ...base, precision };
  return {
    englishAudio: { all: one, anime: one },
    subtitlesOnly: { all: one, anime: one },
  };
}

describe('compare', () => {
  it('allows English-audio precision to fall up to 2 points', () => {
    expect(compare(withPrecision(0.9), withPrecision(0.92))).toMatchObject({
      ok: true,
      dropPoints: 2,
    });
    expect(compare(withPrecision(0.95), withPrecision(0.92)).ok).toBe(true);
  });

  it('fails when it falls further, or goes', () => {
    const fell = compare(withPrecision(0.8999), withPrecision(0.92));
    expect(fell).toMatchObject({ ok: false, dropPoints: 2.01 });
    expect(fell.message).toContain('more than the 2 points allowed');
    expect(compare(withPrecision(null), withPrecision(0.92)).ok).toBe(false);
  });

  it('passes when the baseline has no precision', () => {
    expect(compare(withPrecision(0.5), withPrecision(null)).ok).toBe(true);
  });
});

describe('markdown', () => {
  it('shows the table, the changes and the wrong answers', () => {
    const wrong = entry(['ja'], ['en']);
    const outcomes: Outcome[] = [{ entry: wrong, verdict: said(['ja', 'en']) }];
    const current = withPrecision(0.9);
    const comparison = compare(current, withPrecision(0.95));
    const text = markdown({
      current,
      baseline: withPrecision(0.95),
      comparison,
      outcomes,
      notes: ['A note.'],
    });
    expect(text).toContain('**Fail**: English-audio precision fell 5.0 points');
    expect(text).toContain('| Has English audio | all | 10 | 90.0% (−5.0) | 100.0% (=) |');
    expect(text).toContain('- A note.');
    expect(text).toContain(`\`${wrong.id}\` (anime) said yes: audio ja+en`);
  });
});

describe('baseline.json', () => {
  it('is a report', () => {
    const baseline: unknown = JSON.parse(
      readFileSync(new URL('baseline.json', import.meta.url), 'utf8'),
    );
    expect(() => BaselineSchema.parse(baseline)).not.toThrow();
  });
});
