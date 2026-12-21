import {
  IndexerIdSchema,
  InfoHashSchema,
  LanguageCodeSchema,
  LanguageSignalSchema,
  PluginError,
} from '@arrhub/contracts';
import type {
  LanguageSignal,
  LanguageStage,
  LanguageStageContext,
  LanguageStageRelease,
  LanguageVerdict,
  ReleaseId,
} from '@arrhub/contracts';
import { FakeLanguageStage } from '@arrhub/contracts/fakes';
import { openMemoryDatabase } from '@arrhub/db';
import type { SeenRelease } from '@arrhub/db';
import { beforeEach, describe, expect, it } from 'vitest';
import { LanguagePipeline } from './pipeline.js';
import type { JudgeContext, VerdictStore } from './pipeline.js';

const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);

const tiers: Record<LanguageStage, number> = {
  release_name: 0,
  indexer_metadata: 1,
  file_list: 2,
  ai_judge: 3,
  downloaded_file_check: 4,
};

function signal(stage: LanguageStage, audio: string[], confidence: number): LanguageSignal {
  return LanguageSignalSchema.parse({
    stage,
    audioLanguages: audio,
    subtitleLanguages: [],
    confidence,
    reasons: [`${stage} heard ${audio.join('+')}`],
    checkedAt: at,
  });
}

function stage(id: LanguageStage, audio?: string[], confidence = 0.5): FakeLanguageStage {
  return new FakeLanguageStage({
    id,
    costTier: tiers[id],
    ...(audio && { result: { signal: signal(id, audio, confidence) } }),
  });
}

class MapStore implements VerdictStore {
  readonly verdicts = new Map<ReleaseId, LanguageVerdict>();
  getVerdict(id: ReleaseId) {
    return this.verdicts.get(id);
  }
  saveVerdict(id: ReleaseId, verdict: LanguageVerdict) {
    this.verdicts.set(id, verdict);
    return true;
  }
}

const seen: SeenRelease = {
  parsed: {
    rawTitle: 'Frieren.S01.1080p.WEB.Dual-Audio-GRP',
    alternativeTitles: [],
    seasons: [1],
    episodes: [],
    absoluteEpisodes: [],
    complete: true,
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
  },
  releaseName: 'Frieren.S01.1080p.WEB.Dual-Audio-GRP',
  indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
  downloadUrl: 'https://indexer.example/download/1.torrent',
  infoHash: InfoHashSchema.parse('08ada5a7a6183aae1e09d831df6748d566095a10'),
  sizeBytes: 20_000_000_000,
  categories: [5070],
  attributes: {},
};

const release = {
  ...seen,
  id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff',
  createdAt: at,
} as unknown as LanguageStageRelease;

const context: JudgeContext = {
  title: {
    mediaType: 'anime',
    title: 'A title',
    originalLanguage: LanguageCodeSchema.parse('ja'),
  },
  preference: 'english_preferred',
};

const ran = (...stages: FakeLanguageStage[]) => stages.map((fake) => fake.calls.length);

describe('LanguagePipeline', () => {
  let store: MapStore;
  beforeEach(() => {
    store = new MapStore();
  });

  const pipeline = (stages: FakeLanguageStage[], threshold?: number) =>
    new LanguagePipeline({ stages, store, now, threshold: () => threshold });

  it('runs cheapest first and stops once confident', async () => {
    const ai = stage('ai_judge', ['ja'], 0.9);
    const files = stage('file_list', ['en', 'ja'], 0.9);
    const name = stage('release_name', ['en', 'ja'], 0.85);
    const verdict = await pipeline([ai, files, name]).judge(release, context);
    expect(ran(name, files, ai)).toEqual([1, 0, 0]);
    expect(verdict).toMatchObject({ decidingStage: 'release_name', confidence: 0.85 });
  });

  it('uses the threshold setting', async () => {
    const name = stage('release_name', ['en'], 0.85);
    const files = stage('file_list', ['en'], 0.9);
    await pipeline([name, files], 0.9).judge(release, context);
    expect(ran(name, files)).toEqual([1, 1]);
  });

  it('calls the AI only while unsure, and gives it what earlier stages found', async () => {
    const name = stage('release_name', ['ja'], 0.4);
    const files = new FakeLanguageStage({
      id: 'file_list',
      costTier: 2,
      result: {
        findings: { files: [{ index: 0, path: 'Eng Dub/01.mkv', sizeBytes: 1, wanted: true }] },
      },
    });
    const ai = stage('ai_judge', ['ja', 'en'], 0.9);
    const verdict = await pipeline([name, files, ai]).judge(release, context);
    expect(ran(name, files, ai)).toEqual([1, 1, 1]);
    expect(verdict).toMatchObject({ decidingStage: 'ai_judge', confidence: 0.9 });
    const aiContext = ai.calls[0]?.args[1] as LanguageStageContext;
    expect(aiContext.signals.map((found) => found.stage)).toEqual(['release_name']);
    expect(aiContext.findings.files).toHaveLength(1);
  });

  it('calls the AI when stages disagree, even above the threshold', async () => {
    // 0.95 × (1 − 0.1) is 0.855, above the threshold, but the signals still disagree.
    const name = stage('release_name', ['en'], 0.1);
    const indexer = stage('indexer_metadata', ['ja'], 0.95);
    const ai = stage('ai_judge', ['ja'], 0.9);
    const verdict = await pipeline([name, indexer, ai]).judge(release, context);
    expect(ran(name, indexer, ai)).toEqual([1, 1, 1]);
    expect(verdict?.decidingStage).toBe('ai_judge');
  });

  it('never runs the post-download check before the files are there', async () => {
    const check = stage('downloaded_file_check', ['ja'], 1);
    expect(await pipeline([check]).judge(release, context)).toBeUndefined();
    expect(ran(check)).toEqual([0]);
  });

  it('caches the verdict, so no stage runs twice for a release', async () => {
    const name = stage('release_name', ['ja'], 0.4);
    const ai = stage('ai_judge', ['ja'], 0.6);
    const engine = pipeline([name, ai]);
    const first = await engine.judge(release, context);
    const second = await engine.judge(release, context);
    expect(ran(name, ai)).toEqual([1, 1]);
    expect(second).toEqual(first);
    expect(store.getVerdict(release.id)).toEqual(first);
  });

  it('shares a judgement that is already running', async () => {
    const ai = stage('ai_judge', ['ja'], 0.9);
    const engine = pipeline([ai]);
    const [first, second] = await Promise.all([
      engine.judge(release, context),
      engine.judge(release, context),
    ]);
    expect(ran(ai)).toEqual([1]);
    expect(second).toBe(first);
  });

  it('runs only the post-download check on a cached verdict', async () => {
    const name = stage('release_name', ['en', 'ja'], 0.9);
    const check = stage('downloaded_file_check', ['ja'], 0.95);
    const engine = pipeline([name, check]);
    await engine.judge(release, context);
    const downloaded = { ...context, downloadedFiles: ['/downloads/Frieren/01.mkv'] };
    const verdict = await engine.judge(release, downloaded);
    await engine.judge(release, downloaded);
    expect(ran(name, check)).toEqual([1, 1]);
    expect(verdict).toMatchObject({ decidingStage: 'downloaded_file_check', confidence: 0.95 });
    expect(verdict?.audioLanguages).toEqual(['ja']);
  });

  it('treats a failing stage as silent and does not cache until the AI has answered', async () => {
    const name = stage('release_name', ['ja'], 0.5);
    const indexer = stage('indexer_metadata', ['ja'], 0.5);
    indexer.fail('evaluate', new PluginError('unreachable', 'No answer'));
    // Says nothing, as when no AI is set up.
    const ai = new FakeLanguageStage({ id: 'ai_judge', costTier: 3 });
    const engine = pipeline([name, indexer, ai]);
    expect(await engine.judge(release, context)).toMatchObject({ decidingStage: 'release_name' });
    expect(store.verdicts.size).toBe(0);

    indexer.recover('evaluate');
    expect((await engine.judge(release, context))?.signals).toHaveLength(2);
    expect(store.verdicts.size).toBe(1);
    expect(ran(name, indexer, ai)).toEqual([2, 2, 2]);
  });

  it('caches an AI answer even when another stage failed', async () => {
    const indexer = stage('indexer_metadata', ['ja'], 0.5);
    indexer.fail('evaluate', new PluginError('unreachable', 'No answer'));
    const ai = stage('ai_judge', ['ja'], 0.6);
    const engine = pipeline([indexer, ai]);
    await engine.judge(release, context);
    await engine.judge(release, context);
    expect(ran(ai)).toEqual([1]);
  });

  describe('when the AI judge could not answer', () => {
    const unreachable = () => new PluginError('unreachable', 'The AI judge got no answer');
    const files = () =>
      new FakeLanguageStage({
        id: 'file_list',
        costTier: 2,
        result: {
          signal: signal('file_list', ['ja'], 0.4),
          findings: { files: [{ index: 0, path: 'Eng Dub/01.mkv', sizeBytes: 1, wanted: true }] },
        },
      });

    it('caches the verdict as pending', async () => {
      const name = stage('release_name', ['ja'], 0.5);
      const ai = stage('ai_judge', ['ja', 'en'], 0.9);
      ai.fail('evaluate', unreachable());
      const verdict = await pipeline([name, ai]).judge(release, context);
      expect(verdict).toMatchObject({ decidingStage: 'release_name', aiPending: true });
      expect(store.getVerdict(release.id)).toEqual(verdict);
    });

    it('runs only the judge next time, with what the earlier stages found', async () => {
      const name = stage('release_name', ['ja'], 0.3);
      const list = files();
      const ai = stage('ai_judge', ['ja', 'en'], 0.9);
      ai.fail('evaluate', unreachable());
      const engine = pipeline([name, list, ai]);
      await engine.judge(release, context);

      // Still out of reach: nothing else runs, and the verdict stays as it was.
      const still = await engine.judge(release, context);
      expect(ran(name, list, ai)).toEqual([1, 1, 2]);
      expect(still?.aiPending).toBe(true);

      ai.recover('evaluate');
      const verdict = await engine.judge(release, context);
      expect(ran(name, list, ai)).toEqual([1, 1, 3]);
      expect(verdict).toMatchObject({ decidingStage: 'ai_judge' });
      expect(verdict?.aiPending).toBeUndefined();
      expect(verdict?.signals.map((found) => found.stage)).toEqual([
        'release_name',
        'file_list',
        'ai_judge',
      ]);
      const aiContext = ai.calls[2]?.args[1] as LanguageStageContext;
      expect(aiContext.findings.files).toHaveLength(1);
      expect(aiContext.signals.map((found) => found.stage)).toEqual(['release_name', 'file_list']);

      await engine.judge(release, context);
      expect(ran(name, list, ai)).toEqual([1, 1, 3]);
      expect(store.getVerdict(release.id)?.aiPending).toBeUndefined();
    });

    it('asks the judge again from a pipeline that did not make the verdict', async () => {
      const ai = stage('ai_judge', ['ja', 'en'], 0.9);
      ai.fail('evaluate', unreachable());
      await pipeline([stage('release_name', ['ja'], 0.3), ai]).judge(release, context);

      ai.recover('evaluate');
      const name = stage('release_name', ['ja'], 0.3);
      const verdict = await pipeline([name, ai]).judge(release, context);
      expect(ran(name, ai)).toEqual([0, 2]);
      expect(verdict?.decidingStage).toBe('ai_judge');
      // Its findings were in the other pipeline's memory, so the judge goes without.
      expect((ai.calls[1]?.args[1] as LanguageStageContext).findings).toEqual({});
    });

    it('makes the verdict final when the judge says nothing, as once no AI is set up', async () => {
      const name = stage('release_name', ['ja'], 0.3);
      const ai = stage('ai_judge', ['ja'], 0.9);
      ai.fail('evaluate', unreachable());
      const engine = pipeline([name, ai]);
      await engine.judge(release, context);

      ai.recover('evaluate');
      ai.result = undefined;
      const verdict = await engine.judge(release, context);
      expect(verdict).toMatchObject({ decidingStage: 'release_name' });
      expect(verdict?.aiPending).toBeUndefined();
      expect(store.getVerdict(release.id)?.aiPending).toBeUndefined();
      await engine.judge(release, context);
      expect(ran(name, ai)).toEqual([1, 2]);
    });

    it('keeps a verdict pending in a pipeline without the judge', async () => {
      const ai = stage('ai_judge', ['ja'], 0.9);
      ai.fail('evaluate', unreachable());
      const name = stage('release_name', ['ja'], 0.3);
      await pipeline([name, ai]).judge(release, context);
      const verdict = await pipeline([name]).judge(release, context);
      expect(verdict?.aiPending).toBe(true);
      expect(ran(name)).toEqual([1]);
    });

    it('drops the mark once the post-download check makes the verdict sure', async () => {
      const ai = stage('ai_judge', ['ja'], 0.9);
      ai.fail('evaluate', unreachable());
      await pipeline([stage('release_name', ['ja'], 0.3), ai]).judge(release, context);
      const check = stage('downloaded_file_check', ['ja'], 0.95);
      const downloaded = { ...context, downloadedFiles: ['/downloads/Frieren/01.mkv'] };
      const verdict = await pipeline([check]).judge(release, downloaded);
      expect(verdict).toMatchObject({ decidingStage: 'downloaded_file_check' });
      expect(verdict?.aiPending).toBeUndefined();
    });

    it('no longer asks the judge once a lower threshold makes the verdict sure', async () => {
      const name = stage('release_name', ['ja'], 0.6);
      const ai = stage('ai_judge', ['ja'], 0.9);
      ai.fail('evaluate', unreachable());
      await pipeline([name, ai]).judge(release, context);
      ai.recover('evaluate');
      const verdict = await pipeline([name, ai], 0.5).judge(release, context);
      expect(ran(name, ai)).toEqual([1, 1]);
      expect(verdict?.aiPending).toBeUndefined();
    });

    it('does not cache when another stage failed too', async () => {
      const name = stage('release_name', ['ja'], 0.3);
      const indexer = stage('indexer_metadata', ['ja'], 0.5);
      indexer.fail('evaluate', unreachable());
      const ai = stage('ai_judge', ['ja'], 0.9);
      ai.fail('evaluate', unreachable());
      const verdict = await pipeline([name, indexer, ai]).judge(release, context);
      expect(verdict?.aiPending).toBe(true);
      expect(store.verdicts.size).toBe(0);
    });
  });

  it('lets other errors through', async () => {
    const name = stage('release_name', ['ja'], 0.5);
    name.fail('evaluate', new TypeError('bug'));
    await expect(pipeline([name]).judge(release, context)).rejects.toThrow('bug');
  });

  it('refuses a signal for another stage', async () => {
    const name = new FakeLanguageStage({
      id: 'release_name',
      result: { signal: signal('ai_judge', ['en'], 1) },
    });
    await expect(pipeline([name]).judge(release, context)).rejects.toThrow(/ai_judge/);
  });

  it('refuses two stages with the same id', () => {
    expect(() => pipeline([stage('release_name'), stage('release_name')])).toThrow(/release_name/);
  });

  it('stops when the call is aborted', async () => {
    const name = stage('release_name', ['ja'], 0.5);
    const signal = AbortSignal.abort();
    await expect(pipeline([name]).judge(release, context, { signal })).rejects.toThrow();
    expect(store.verdicts.size).toBe(0);
  });

  it('explains every signal behind a cached verdict', async () => {
    const name = stage('release_name', ['en'], 0.5);
    const indexer = stage('indexer_metadata', ['ja'], 0.9);
    const engine = pipeline([name, indexer]);
    expect(engine.explain(release.id)).toBeUndefined();
    await engine.judge(release, context);
    const explanation = engine.explain(release.id);
    expect(explanation?.signals.map((found) => found.stage)).toEqual([
      'release_name',
      'indexer_metadata',
    ]);
    expect(explanation?.disagreeing).toEqual(['release_name']);
    expect(explanation?.verdict.decidingStage).toBe('indexer_metadata');
  });

  it('caches in the database, per info hash', async () => {
    const database = openMemoryDatabase();
    const stored = database.releases.record(seen);
    const ai = stage('ai_judge', ['ja', 'en'], 0.9);
    const engine = new LanguagePipeline({ stages: [ai], store: database.releases, now });
    const verdict = await engine.judge(stored, context);
    expect(database.releases.getVerdict(stored.id)).toEqual(verdict);

    // The same torrent seen again, from another link, keeps its verdict.
    const again = database.releases.record({ ...seen, downloadUrl: 'https://other.example/1' });
    expect(again.id).toBe(stored.id);
    await engine.judge(again, context);
    expect(ran(ai)).toEqual([1]);
    expect(engine.explain(again.id)?.verdict).toEqual(verdict);
  });
});
