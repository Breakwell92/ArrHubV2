import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpAiClient } from '@arrhub/ai';
import { LanguageCodeSchema, LanguageSignalSchema, PluginError } from '@arrhub/contracts';
import type {
  LanguageStageContext,
  LanguageStageRelease,
  LanguageVerdict,
  ReleaseId,
  TorrentFile,
} from '@arrhub/contracts';
import { FakeAiClient, FakeLanguageStage } from '@arrhub/contracts/fakes';
import { animeReleaseParser } from '@arrhub/parser';
import { afterEach, describe, expect, it } from 'vitest';
import { LanguagePipeline } from '../../pipeline/pipeline.js';
import type { JudgeContext, VerdictStore } from '../../pipeline/pipeline.js';
import { ReleaseNameStage } from '../name/name-stage.js';
import { AiJudgeStage, judgePrompt } from './ai-stage.js';
import { promptVersion } from './prompt.js';

const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);
const name = '[Grp] Some Show - 01 [1080p][Dual Audio][Multi-Subs]';

const release = {
  id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
  parsed: animeReleaseParser.parse(name),
  releaseName: name,
  indexerId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01',
  sizeBytes: 1_000_000_000,
  categories: [],
  attributes: {},
  createdAt: at,
} as unknown as LanguageStageRelease;

// Stands for TMDB data: none of it may reach a model.
const tmdbTitle = {
  mediaType: 'anime' as const,
  title: 'Zorblax Tmdb Title',
  originalTitle: 'Quuxle Original',
  year: 2024,
  originalLanguage: LanguageCodeSchema.parse('ko'),
};

const file = (path: string, index: number): TorrentFile => ({
  path,
  sizeBytes: 500_000_000,
  index,
  wanted: true,
});

const context = (extra: Partial<LanguageStageContext> = {}): LanguageStageContext => ({
  title: tmdbTitle,
  preference: 'english_required',
  signals: [
    LanguageSignalSchema.parse({
      stage: 'release_name',
      audioLanguages: ['ko', 'en'],
      subtitleLanguages: [],
      confidence: 0.6,
      reasons: ['dual audio: Zorblax Tmdb Title is Korean'],
      checkedAt: at,
    }),
  ],
  findings: {
    description: 'Audio: Japanese, English\nSubtitles: English',
    files: [file('Some Show/Some Show - 01.mkv', 0), file('Some Show/Subs/01.eng.ass', 1)],
  },
  ...extra,
});

const answer = (value: unknown) => new FakeAiClient(() => value);

describe('judgePrompt', () => {
  it('holds the release name, its language words, the files without folders and the description', () => {
    const prompt = judgePrompt(release, context());
    expect(prompt).toContain(name);
    expect(prompt).toContain('Language words in the name: Dual Audio');
    expect(prompt).toContain('- Some Show - 01.mkv (500000000 bytes)');
    expect(prompt).toContain('- 01.eng.ass');
    expect(prompt).not.toContain('Some Show/');
    expect(prompt).toContain('Audio: Japanese, English');
    expect(prompt).toContain('needs English audio');
  });

  it('leaves out the title, the original language and what earlier stages said', () => {
    const prompt = judgePrompt(release, context());
    expect(prompt).not.toMatch(/Zorblax|Quuxle|2024|Korean|\bko\b/);
  });

  it('caps a long file list', () => {
    const files = Array.from({ length: 45 }, (_, index) => file(`ep${String(index)}.mkv`, index));
    const prompt = judgePrompt(release, context({ findings: { files } }));
    expect(prompt).toContain('- ep39.mkv');
    expect(prompt).not.toContain('- ep40.mkv');
    expect(prompt).toContain('leaves out 5 more files');
  });
});

describe('AiJudgeStage', () => {
  it('runs at cost tier 3 as the ai_judge stage', () => {
    const stage = new AiJudgeStage({ ai: new FakeAiClient() });
    expect(stage.id).toBe('ai_judge');
    expect(stage.costTier).toBe(3);
  });

  it('turns the answer into a signal with tidy codes, a capped confidence and the prompt version', async () => {
    const stage = new AiJudgeStage({
      ai: answer({
        audio: ['jpn', 'English', 'en'],
        subtitles: ['en-GB'],
        confidence: 0.97,
        reason: 'Dual Audio\nand an English .ass file',
      }),
      now,
    });
    const result = await stage.evaluate(release, context());
    expect(result?.signal).toEqual({
      stage: 'ai_judge',
      audioLanguages: ['ja', 'en'],
      subtitleLanguages: ['en'],
      confidence: 0.9,
      reasons: [`AI judge (${promptVersion}, fake-model): Dual Audio and an English .ass file`],
      checkedAt: at,
    });
  });

  it('says nothing when no AI is set up', async () => {
    const stage = new AiJudgeStage({ ai: new FakeAiClient() });
    expect(await stage.evaluate(release, context())).toBeUndefined();
    const notSetUp = new AiJudgeStage({ ai: new FakeAiClient(), configured: () => false });
    expect(await notSetUp.evaluate(release, context())).toBeUndefined();
  });

  it('throws an unreachable PluginError when an AI is set up but gives no answer', async () => {
    const stage = new AiJudgeStage({ ai: new FakeAiClient(), configured: () => true });
    const failure = stage.evaluate(release, context());
    await expect(failure).rejects.toBeInstanceOf(PluginError);
    await expect(failure).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('says nothing when the model names no language', async () => {
    const stage = new AiJudgeStage({
      ai: answer({ audio: ['unknown'], subtitles: [], confidence: 0.2, reason: 'no idea' }),
    });
    expect(await stage.evaluate(release, context())).toBeUndefined();
  });

  it('passes the abort signal on', async () => {
    const stage = new AiJudgeStage({ ai: answer({}) });
    const controller = new AbortController();
    controller.abort();
    await expect(
      stage.evaluate(release, context(), { signal: controller.signal }),
    ).rejects.toThrow();
  });
});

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

const sure = { audio: ['ja', 'en'], subtitles: ['en'], confidence: 0.85, reason: 'both named' };
const judgeContext: JudgeContext = { title: tmdbTitle, preference: 'english_required' };

describe('AiJudgeStage in the pipeline', () => {
  it('is asked once when the cheaper stages are unsure, and the cached verdict is reused', async () => {
    const ai = answer(sure);
    const pipeline = new LanguagePipeline({
      stages: [new ReleaseNameStage({ now }), new AiJudgeStage({ ai, now })],
      store: new MapStore(),
      threshold: () => 0.99,
      now,
    });
    const verdict = await pipeline.judge(release, judgeContext);
    expect(verdict?.decidingStage).toBe('ai_judge');
    expect(verdict?.audioLanguages).toEqual(['ja', 'en']);
    await pipeline.judge(release, judgeContext);
    expect(ai.calls).toHaveLength(1);
  });

  it('keeps the verdict pending while the AI is down, and asks only the judge once it is back', async () => {
    const ai = new FakeAiClient();
    const store = new MapStore();
    const name = new FakeLanguageStage({
      result: {
        signal: LanguageSignalSchema.parse({
          stage: 'release_name',
          audioLanguages: ['ja'],
          subtitleLanguages: [],
          confidence: 0.4,
          reasons: ['Japanese named'],
          checkedAt: at,
        }),
      },
    });
    const pipeline = new LanguagePipeline({
      stages: [name, new AiJudgeStage({ ai, configured: () => true, now })],
      store,
      now,
    });
    const pending = await pipeline.judge(release, judgeContext);
    expect(pending).toMatchObject({ decidingStage: 'release_name', aiPending: true });
    expect(store.verdicts.get(release.id)?.aiPending).toBe(true);

    ai.answer = () => sure;
    const verdict = await pipeline.judge(release, judgeContext);
    expect(verdict?.decidingStage).toBe('ai_judge');
    expect(verdict?.aiPending).toBeUndefined();
    expect(name.calls).toHaveLength(1);
    expect(ai.calls).toHaveLength(2);
  });

  it('leaves the verdict final when no AI is set up', async () => {
    const ai = new FakeAiClient();
    const store = new MapStore();
    const pipeline = new LanguagePipeline({
      stages: [
        new ReleaseNameStage({ now }),
        new AiJudgeStage({ ai, configured: () => false, now }),
      ],
      store,
      threshold: () => 0.99,
      now,
    });
    const verdict = await pipeline.judge(release, judgeContext);
    expect(verdict?.aiPending).toBeUndefined();
    ai.answer = () => sure;
    expect(await pipeline.judge(release, judgeContext)).toEqual(verdict);
    expect(ai.calls).toHaveLength(1);
  });

  it('is not asked when a cheaper stage is sure', async () => {
    const ai = answer(sure);
    const first = new FakeLanguageStage({
      result: {
        signal: LanguageSignalSchema.parse({
          stage: 'release_name',
          audioLanguages: ['en'],
          subtitleLanguages: [],
          confidence: 0.95,
          reasons: ['English named'],
          checkedAt: at,
        }),
      },
    });
    const pipeline = new LanguagePipeline({
      stages: [first, new AiJudgeStage({ ai, now })],
      store: new MapStore(),
      now,
    });
    expect((await pipeline.judge(release, judgeContext))?.decidingStage).toBe('release_name');
    expect(ai.calls).toHaveLength(0);
  });
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
}, 60_000);

/** An OpenAI-compatible model server on loopback that records each request body. */
async function fakeModel(content: string, status = 200) {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      bodies.push(raw);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, bodies };
}

describe('AiJudgeStage with a model server', () => {
  it('never sends the TMDB title or original language, even after stage 1 used them', async () => {
    const model = await fakeModel(JSON.stringify(sure));
    const busy = await fakeModel('', 503);
    const ai = new HttpAiClient({
      local: { protocol: 'openai', baseUrl: busy.url, model: 'local' },
      fallback: 'frontier',
      frontier: { protocol: 'openai', baseUrl: model.url, model: 'frontier', apiKey: 'sk-test' },
      // Generous, as loopback can be slow on a busy machine.
      timeoutSeconds: 30,
    });
    const details = new FakeLanguageStage({
      id: 'indexer_metadata',
      costTier: 1,
      result: { findings: { description: 'Audio: Japanese, English' } },
    });
    const pipeline = new LanguagePipeline({
      stages: [new ReleaseNameStage({ now }), details, new AiJudgeStage({ ai, now })],
      store: new MapStore(),
      threshold: () => 0.99,
      now,
    });

    const verdict = await pipeline.judge(release, judgeContext);

    // Stage 1 read the original language from the title, so earlier signals carry it.
    expect(verdict?.signals[0]?.audioLanguages).toContain('ko');
    // The local model was busy, so the client's fallback answered.
    expect(verdict?.decidingStage).toBe('ai_judge');
    expect(verdict?.reasons[0]).toContain('frontier');
    expect(busy.bodies).toHaveLength(1);
    expect(model.bodies).toHaveLength(1);
    for (const body of [...busy.bodies, ...model.bodies]) {
      expect(body).toContain('Dual Audio');
      expect(body).toContain('Audio: Japanese, English');
      expect(body).not.toMatch(/Zorblax|Quuxle|Korean|\bko\b/i);
      expect(body).not.toContain('sk-test');
    }
  }, 60_000);
});
