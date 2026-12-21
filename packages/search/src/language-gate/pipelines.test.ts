import { LanguageCodeSchema, ReleaseIdSchema } from '@arrhub/contracts';
import type {
  LanguageStageContext,
  LanguageStageRelease,
  LanguageVerdict,
  ReleaseId,
} from '@arrhub/contracts';
import { FakeLanguageStage } from '@arrhub/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { languagePipelines } from './pipelines.js';

const at = '2026-12-21T00:00:00.000Z';
const id = ReleaseIdSchema.parse('40000000-0000-4000-8000-000000000001');
const release = { id, releaseName: 'Show - 01' } as LanguageStageRelease;
const context: Omit<LanguageStageContext, 'signals' | 'findings'> = {
  title: { mediaType: 'anime', title: 'Show' },
  preference: 'english_preferred',
};

const says = (stage: 'release_name' | 'file_list', confidence: number) => ({
  signal: {
    stage,
    audioLanguages: [LanguageCodeSchema.parse('en')],
    subtitleLanguages: [],
    confidence,
    reasons: ['a fake stage said so'],
    checkedAt: at,
  },
});

const setUp = (nameConfidence: number) => {
  const rows = new Map<ReleaseId, LanguageVerdict>();
  const store = {
    getVerdict: (key: ReleaseId) => rows.get(key),
    saveVerdict: (key: ReleaseId, verdict: LanguageVerdict) => Boolean(rows.set(key, verdict)),
  };
  const name = new FakeLanguageStage({ result: says('release_name', nameConfidence) });
  const files = new FakeLanguageStage({
    id: 'file_list',
    costTier: 2,
    result: says('file_list', 0.95),
  });
  const pipelines = languagePipelines({ stages: [files, name], store, now: () => new Date(at) });
  const calls = (stage: FakeLanguageStage) => stage.calls.length;
  return { ...pipelines, rows, name, files, calls };
};

describe('languagePipelines', () => {
  it('leaves the file list for the grab, which judges an unsure verdict again', async () => {
    const { search, grab, files, calls, rows } = setUp(0.5);
    expect((await search.judge(release, context))?.confidence).toBe(0.5);
    expect(calls(files)).toBe(0);

    const verdict = await grab.judge(release, context);
    expect(calls(files)).toBe(1);
    expect(verdict?.decidingStage).toBe('file_list');
    expect(rows.get(id)?.decidingStage).toBe('file_list');
  });

  it('keeps a sure verdict at the grab', async () => {
    const { search, grab, name, files, calls } = setUp(0.9);
    await search.judge(release, context);
    await grab.judge(release, context);
    expect(calls(name)).toBe(1);
    expect(calls(files)).toBe(0);
  });
});
