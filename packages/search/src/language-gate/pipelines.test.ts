import { LanguageCodeSchema, PluginError, ReleaseIdSchema } from '@arrhub/contracts';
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

const says = (stage: 'release_name' | 'file_list' | 'ai_judge', confidence: number) => ({
  signal: {
    stage,
    audioLanguages: [LanguageCodeSchema.parse('en')],
    subtitleLanguages: [],
    confidence,
    reasons: ['a fake stage said so'],
    checkedAt: at,
  },
});

const setUp = (nameConfidence: number, filesConfidence = 0.95) => {
  const rows = new Map<ReleaseId, LanguageVerdict>();
  const store = {
    getVerdict: (key: ReleaseId) => rows.get(key),
    saveVerdict: (key: ReleaseId, verdict: LanguageVerdict) => Boolean(rows.set(key, verdict)),
  };
  const name = new FakeLanguageStage({ result: says('release_name', nameConfidence) });
  const files = new FakeLanguageStage({
    id: 'file_list',
    costTier: 2,
    result: says('file_list', filesConfidence),
  });
  const judge = new FakeLanguageStage({
    id: 'ai_judge',
    costTier: 3,
    result: says('ai_judge', 0.9),
  });
  const pipelines = languagePipelines({
    stages: [files, name, judge],
    store,
    now: () => new Date(at),
  });
  const calls = (stage: FakeLanguageStage) => stage.calls.length;
  return { ...pipelines, rows, name, files, judge, calls };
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

  it('asks only the AI judge at the next grab when the verdict waits on it', async () => {
    const { search, grab, name, files, judge, calls, rows } = setUp(0.3, 0.4);
    judge.fail('evaluate', new PluginError('unreachable', 'The GPU is busy'));
    await search.judge(release, context);
    const pending = await grab.judge(release, context);
    expect(pending?.aiPending).toBe(true);
    expect(rows.get(id)?.aiPending).toBe(true);
    expect([calls(name), calls(files), calls(judge)]).toEqual([2, 1, 1]);

    // The search pipeline has no judge, so it keeps the verdict pending.
    expect((await search.judge(release, context))?.aiPending).toBe(true);

    judge.recover('evaluate');
    const verdict = await grab.judge(release, context);
    expect([calls(name), calls(files), calls(judge)]).toEqual([2, 1, 2]);
    expect(verdict?.decidingStage).toBe('ai_judge');
    expect(verdict?.aiPending).toBeUndefined();
    expect(rows.get(id)?.aiPending).toBeUndefined();
  });
});
