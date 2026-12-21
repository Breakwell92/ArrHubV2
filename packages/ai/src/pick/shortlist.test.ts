import { IndexerIdSchema, LanguageVerdictSchema, ReleaseIdSchema } from '@arrhub/contracts';
import type { ParsedRelease } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { comparePrompt, pickPrompt, shortlistJson, toShortlistLine } from './shortlist.js';
import type { AiPickCandidate } from './shortlist.js';

const now = new Date('2026-12-21T10:00:00.000Z');

const parsed = (name: string, extra: Partial<ParsedRelease> = {}): ParsedRelease => ({
  rawTitle: name,
  alternativeTitles: [],
  seasons: [],
  episodes: [],
  absoluteEpisodes: [],
  complete: false,
  audioLanguages: [],
  subtitleLanguages: [],
  languageTokens: [],
  proper: false,
  repack: false,
  ...extra,
});

const verdict = LanguageVerdictSchema.parse({
  audioLanguages: ['en'],
  subtitleLanguages: ['en', 'fr'],
  confidence: 0.954,
  decidingStage: 'release_name',
  reasons: [],
  signals: [],
  checkedAt: '2026-12-21T09:00:00.000Z',
});

const candidate = (extra: Partial<AiPickCandidate> = {}): AiPickCandidate => {
  const id = ReleaseIdSchema.parse('00000000-0000-4000-8000-000000000001');
  const name = 'Some.Film.2024.1080p.WEB-DL.DDP5.1.H.264-NTb';
  return {
    release: {
      id,
      releaseName: name,
      parsed: parsed(name, { quality: 'WEBDL-1080p', releaseGroup: 'NTb' }),
      indexerId: IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000aa'),
      sizeBytes: 4_210_000_000,
      seeders: 140,
      publishDate: '2026-12-18T09:00:00.000Z',
    },
    entry: {
      releaseId: id,
      score: 81.6,
      reasons: ['Matches the profile'],
      verdict,
      meetsRequirements: true,
      qualityName: 'WEBDL-1080p',
      sizeBytes: 4_210_000_000,
      seeders: 140,
    },
    maxSizeBytes: 10_000_000_000,
    ...extra,
  };
};

describe('toShortlistLine', () => {
  it('carries quality, size, size limit, seeders, age, group, language and score', () => {
    expect(toShortlistLine(candidate(), 0, now)).toEqual({
      n: 1,
      name: 'Some.Film.2024.1080p.WEB-DL.DDP5.1.H.264-NTb',
      quality: 'WEBDL-1080p',
      sizeGb: 4.2,
      limitGb: 10,
      seeders: 140,
      ageDays: 3,
      group: 'NTb',
      audio: ['en'],
      subs: ['en', 'fr'],
      langSure: 0.95,
      score: 82,
    });
  });

  it('leaves out what is unknown', () => {
    const { release, entry } = candidate();
    const bare: AiPickCandidate = {
      release: { ...release, parsed: parsed(release.releaseName), publishDate: undefined },
      entry: { releaseId: entry.releaseId, score: 50, reasons: [], meetsRequirements: true },
    };
    delete bare.release.seeders;
    expect(toShortlistLine(bare, 4, now)).toEqual({
      n: 5,
      name: release.releaseName,
      sizeGb: 4.2,
      score: 50,
    });
  });

  it('copies only the listed fields, whatever else the candidate holds', () => {
    const { release, entry } = candidate();
    const withMore = {
      release: { ...release, overview: 'A heist film', titleId: 'x', downloadUrl: 'magnet:?x' },
      entry: { ...entry, reasons: ['The title is Zorblax'] },
    } as AiPickCandidate;
    const json = JSON.stringify(toShortlistLine(withMore, 0, now));
    expect(json).not.toMatch(/heist|Zorblax|magnet|titleId/);
  });

  it('marks how an offer falls short', () => {
    expect(toShortlistLine({ ...candidate(), kind: 'over_size' }, 0, now).short).toBe('over_size');
  });
});

describe('the prompts', () => {
  it('lays the shortlist out as one JSON line per release, with the taste before it', () => {
    const prompt = pickPrompt({
      mediaType: 'film',
      candidates: [candidate(), candidate()],
      taste: 'prefers smaller files (from 4 manual choices)',
      now,
    });
    expect(prompt).toContain('It is a film.');
    expect(prompt).toContain("The user's taste: prefers smaller files (from 4 manual choices)");
    const json = prompt.slice(prompt.indexOf('['));
    expect(JSON.parse(json)).toHaveLength(2);
    expect(json.split('\n')).toHaveLength(4);
    expect(shortlistJson([candidate()], now)).toBe(
      `[\n${JSON.stringify(toShortlistLine(candidate(), 0, now))}\n]`,
    );
  });

  it('has no taste line without a taste', () => {
    expect(pickPrompt({ mediaType: 'anime', candidates: [candidate()], now })).not.toContain(
      'taste',
    );
  });

  it('asks for a comparison of the two offers', () => {
    const prompt = comparePrompt({
      mediaType: 'series',
      offers: [
        { ...candidate(), kind: 'over_size' },
        { ...candidate(), kind: 'lower_quality' },
      ],
      now,
    });
    expect(prompt).toContain('a TV series');
    expect(prompt).toContain('"short":"over_size"');
    expect(prompt).toContain('"short":"lower_quality"');
  });
});
