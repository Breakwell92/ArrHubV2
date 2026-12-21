import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanguageSignalSchema } from '@arrhub/contracts';
import type {
  IndexerId,
  LanguageCode,
  LanguageStageContext,
  LanguageStageRelease,
  MediaType,
  ReleaseId,
} from '@arrhub/contracts';
import { FakeLanguageStage } from '@arrhub/contracts/fakes';
import { animeReleaseParser, filmReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { LanguagePipeline } from '../../pipeline/pipeline.js';
import { readClaim } from './claims.js';
import { GroupHabits, loadGroupHabits } from './groups.js';
import { ReleaseNameStage, type ReputationPrior } from './name-stage.js';

const at = '2026-12-21T10:00:00.000Z';
const indexerId = '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as IndexerId;
const groups = new GroupHabits([
  { name: 'SubsPlease', audio: 'original', subtitles: ['en' as LanguageCode], confidence: 0.8 },
  { name: 'Golumpa', audio: 'original+en', confidence: 0.65 },
  { name: 'Yameii', audio: 'en', confidence: 0.7 },
]);

function release(name: string, mediaType: MediaType = 'anime'): LanguageStageRelease {
  const parser = mediaType === 'anime' ? animeReleaseParser : filmReleaseParser;
  return {
    id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
    parsed: parser.parse(name),
    releaseName: name,
    indexerId,
    sizeBytes: 1,
    categories: [],
    attributes: {},
    createdAt: at,
  };
}

function context(mediaType: MediaType = 'anime', originalLanguage = 'ja'): LanguageStageContext {
  return {
    title: { mediaType, title: 'A title', originalLanguage: originalLanguage as LanguageCode },
    preference: 'english_preferred',
    signals: [],
    findings: {},
  };
}

const stage = (reputation?: ReputationPrior) =>
  new ReleaseNameStage({ groups, now: () => new Date(at), ...(reputation && { reputation }) });

async function read(name: string, mediaType?: MediaType, original?: string) {
  const result = await stage().evaluate(release(name, mediaType), context(mediaType, original));
  if (result?.signal) LanguageSignalSchema.parse(result.signal);
  return result?.signal;
}

describe('readClaim', () => {
  it.each([
    ['Dual-Audio', 'dual_audio'],
    ['DUAL', 'dual_audio'],
    ['DL', 'dual_audio'],
    ['MULTi', 'multi_audio'],
    ['Multi-Audio', 'multi_audio'],
    ['Multi-Subs', 'multi_subs'],
    ['MultiSub', 'multi_subs'],
    ['Dub', 'dubbed'],
    ['Dubbed', 'dubbed'],
    ['D, P, L1', 'dubbed'],
    ['VOSTFR', 'original_audio'],
    ['VO', 'original_audio'],
    ['OmU', 'original_audio'],
    ['Eng-Subs', 'subbed'],
    ['English-translated', 'subbed'],
    ['ENG', undefined],
    ['vo', undefined],
  ])('reads %s as %s', (token, claim) => {
    expect(readClaim(token)).toBe(claim);
  });
});

describe('ReleaseNameStage', () => {
  it('is the free, first stage', () => {
    expect(stage()).toMatchObject({ id: 'release_name', costTier: 0 });
  });

  it('takes named audio languages from the parser', async () => {
    const signal = await read(
      '[Yameii] ONE PIECE - S23E09 [English Dub] [CR WEB-DL 1080p H264 AAC]',
    );
    expect(signal).toMatchObject({ audioLanguages: ['en'], evidence: 'English, Dub' });
    expect(signal?.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('reads dual audio as the original and English, below the threshold', async () => {
    const signal = await read('[Arid] Dororo Season 1 v2 (BD 1080p HEVC 10-bit FLAC) [Dual-Audio]');
    expect(signal).toMatchObject({ audioLanguages: ['ja', 'en'], confidence: 0.7 });
  });

  it('completes dual audio when one language is named', async () => {
    const signal = await read(
      'Die Schleim Tagebuecher S01 German DL DTS 1080p BluRay x265 10bit-ABJ',
      'anime',
    );
    expect(signal?.audioLanguages).toEqual(['de', 'ja']);
  });

  it('reads VOSTFR as original audio with French subtitles', async () => {
    const signal = await read(
      '[Trix] Kusuriya no Hitorigoto S03E10 [WEBRip 1080p AV1 Opus] (Multi Subs, VOSTFR)',
    );
    expect(signal).toMatchObject({ audioLanguages: ['ja'], subtitleLanguages: ['fr'] });
  });

  it('gives no audio opinion for subtitles alone, at low confidence', async () => {
    const signal = await read('[BATCH] BeyWheelz 1-13 English Subbed Complete');
    expect(signal).toMatchObject({ audioLanguages: [], subtitleLanguages: ['en'] });
    expect(signal?.confidence).toBeLessThan(0.5);
  });

  it('says nothing about a silent name from an unknown group', async () => {
    expect(await read('[Nobody] Some Show - 01 [1080p]')).toBeUndefined();
    expect(await read('Some.Film.2020.1080p.BluRay.x264-GROUP', 'film', 'en')).toBeUndefined();
  });

  it('reads an unnamed dub as English for anime only', async () => {
    expect((await read('[PHF] Akiba Trip S01E07 [Dub] [720p]'))?.audioLanguages).toEqual(['en']);
    expect(await read('Some.Film.2020.DUBBED.1080p.WEB.x264-GROUP', 'film', 'fr')).toBeUndefined();
  });

  it('reads a Russian title as a Russian track beside the original', async () => {
    const signal = await read(
      'Донни Дарко / Donnie Darko (2001) BDRip-AVC | P | LostFilm',
      'film',
      'en',
    );
    expect(signal).toMatchObject({ audioLanguages: ['ru', 'en'], confidence: 0.6 });
  });

  it('falls back on the group habit when the name is silent', async () => {
    const subs = await read('[SubsPlease] Some Show - 01 (1080p) [ABCD1234].mkv');
    expect(subs).toMatchObject({
      audioLanguages: ['ja'],
      subtitleLanguages: ['en'],
      confidence: 0.8,
    });
    const dual = await read('[Golumpa] Some Show - 01 [1080p]');
    expect(dual).toMatchObject({ audioLanguages: ['ja', 'en'], confidence: 0.65 });
  });

  it('lets the name overrule the group habit, and agreement raise confidence', async () => {
    const overruled = await read('[SubsPlease] Some Show - 01 (1080p) [Dual-Audio]');
    expect(overruled).toMatchObject({ audioLanguages: ['ja', 'en'], confidence: 0.7 });
    const agreed = await read('[Golumpa] Some Show - 01 [1080p] [Dual-Audio]');
    expect(agreed?.confidence).toBe(0.75);
  });

  it('uses reputation as a prior, neutral when unknown', async () => {
    const name = '[Arid] Dororo Season 1 v2 (BD 1080p HEVC 10-bit FLAC) [Dual-Audio]';
    const asked: string[] = [];
    const trust =
      (value: number | undefined): ReputationPrior['trust'] =>
      (kind, key, claim) => {
        asked.push(`${kind} ${key} ${claim}`);
        return value;
      };
    const evaluate = async (value: number | undefined) =>
      (await stage({ trust: trust(value) }).evaluate(release(name), context()))?.signal?.confidence;
    expect(await evaluate(undefined)).toBe(0.7);
    expect(asked).toEqual(['release_group Arid dual_audio', `indexer ${indexerId} dual_audio`]);
    expect(await evaluate(0.5)).toBe(0.7);
    expect(await evaluate(1)).toBe(0.95);
    expect(await evaluate(0)).toBe(0.42);
  });

  it('settles the pipeline only when sure', async () => {
    const later = new FakeLanguageStage({ id: 'file_list', costTier: 2 });
    const store = { getVerdict: () => undefined, saveVerdict: () => true };
    const pipeline = new LanguagePipeline({ stages: [later, stage()], store });
    const judge = (name: string) =>
      pipeline.judge(release(name), { title: context().title, preference: 'any' });

    await judge('[Yameii] ONE PIECE - S23E09 [English Dub] [CR WEB-DL 1080p H264 AAC]');
    expect(later.calls).toHaveLength(0);
    const verdict = await judge('[Arid] Dororo Season 1 v2 (BD 1080p HEVC FLAC) [Dual-Audio]');
    expect(later.calls).toHaveLength(1);
    expect(verdict).toMatchObject({ decidingStage: 'release_name', audioLanguages: ['ja', 'en'] });
  });
});

describe('groups.json', () => {
  it('loads, and is shipped with the package', () => {
    expect(loadGroupHabits().find('subsplease')).toMatchObject({ audio: 'original' });
    const manifest = JSON.parse(
      readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
    ) as { files: string[] };
    expect(manifest.files).toContain('data');
  });

  it('rejects an invalid file', () => {
    const folder = mkdtempSync(join(tmpdir(), 'arrhub-groups-'));
    const file = join(folder, 'groups.json');
    try {
      writeFileSync(file, JSON.stringify({ groups: [{ name: 'X', audio: 'klingon' }] }));
      expect(() => loadGroupHabits(file)).toThrow(/groups\.json is invalid/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
