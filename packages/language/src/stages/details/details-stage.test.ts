import { readFileSync } from 'node:fs';
import { IndexerIdSchema, PluginError } from '@arrhub/contracts';
import type {
  IndexerCapabilities,
  LanguageStageContext,
  LanguageStageRelease,
  LanguageVerdict,
  ReleaseId,
} from '@arrhub/contracts';
import { FakeIndexerProvider, FakeLanguageStage } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguagePipeline } from '../../pipeline/pipeline.js';
import { IndexerMetadataStage } from './details-stage.js';

const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);
const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

const indexerId = IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01');
const detailsUrl = 'https://indexer.example/view/1';

// Nyaa's categories, numbered as the Cardigann provider numbers them.
const capabilities: IndexerCapabilities = {
  categories: [
    { id: 1_000_000_012, name: 'Anime - English-translated', mediaTypes: ['anime'], platforms: [] },
    {
      id: 1_000_000_013,
      name: 'Anime - Non-English-translated',
      mediaTypes: ['anime'],
      platforms: [],
    },
    { id: 1_000_000_014, name: 'Anime - Raw', mediaTypes: ['anime'], platforms: [] },
    { id: 5070, name: 'TV/Anime', mediaTypes: ['anime'], platforms: [] },
  ],
  filmIds: [],
  episodeIds: [],
};

let count = 0;
function release(overrides: Partial<LanguageStageRelease> = {}): LanguageStageRelease {
  count += 1;
  return {
    id: `0b5c3a52-8d0c-4c4e-9f0e-${String(count).padStart(12, '0')}` as ReleaseId,
    parsed: {} as LanguageStageRelease['parsed'],
    releaseName: '[ExampleSubs] Sintel - 01 (1080p)',
    indexerId,
    detailsUrl,
    sizeBytes: 1,
    categories: [],
    attributes: {},
    createdAt: at,
    ...overrides,
  };
}

const context: LanguageStageContext = {
  title: { mediaType: 'anime', title: 'Sintel' },
  preference: 'english_preferred',
  signals: [],
  findings: {},
};

function setup(page?: string, options: { minIntervalMs?: number; cacheSize?: number } = {}) {
  const provider = new FakeIndexerProvider({
    indexerId,
    capabilities,
    details: page === undefined ? {} : { [detailsUrl]: page },
  });
  const stage = new IndexerMetadataStage({
    provider: (id) => (id === indexerId ? provider : undefined),
    minIntervalMs: 0,
    now,
    ...options,
  });
  const fetches = () => provider.calls.filter((call) => call.method === 'fetchDetails').length;
  return { provider, stage, fetches };
}

describe('IndexerMetadataStage on saved details pages', () => {
  it.each([
    ['nyaasi-labelled.html', ['ja', 'en'], ['en'], 0.85],
    ['nyaasi-mediainfo.html', ['ja'], ['ja'], 0.9],
    ['nekobt.html', ['ja', 'en'], ['en', 'es'], 0.85],
    ['thepiratebay.html', ['en'], ['en', 'fr', 'de'], 0.9],
    ['thepiratebay.json', ['en', 'fr'], ['en', 'fr', 'es'], 0.85],
    ['rutor.html', ['ru', 'en'], ['ru', 'en'], 0.85],
    ['yts.html', ['en'], [], 0.7],
  ])('reads %s', async (name, audio, subtitles, confidence) => {
    const { stage } = setup(fixture(name));
    const result = await stage.evaluate(release(), context);
    expect(result?.signal).toMatchObject({
      stage: 'indexer_metadata',
      audioLanguages: audio,
      subtitleLanguages: subtitles,
      confidence,
      checkedAt: at,
    });
    expect(result?.signal?.evidence).toBeTruthy();
    expect(result?.findings?.description).toBeTruthy();
  });

  it('never reads the comments', async () => {
    for (const name of ['nyaasi-labelled.html', 'nekobt.html', 'thepiratebay.html', 'rutor.html']) {
      const { stage } = setup(fixture(name));
      const result = await stage.evaluate(release(), context);
      expect(result?.findings?.description).not.toMatch(
        /spanish please|german when|russian would|украинский/i,
      );
    }
  });

  it('gives the description alone when the page names no language', async () => {
    const { stage } = setup(fixture('no-languages.html'));
    const result = await stage.evaluate(release(), context);
    expect(result).toEqual({
      findings: { description: expect.stringContaining('Audio: AAC 2.0') as unknown },
    });
  });
});

describe('IndexerMetadataStage on indexer metadata', () => {
  it('reads Torznab language and subs attributes without a page', async () => {
    const { stage, fetches } = setup();
    const result = await stage.evaluate(
      release({
        detailsUrl: undefined,
        attributes: { language: ['English'], subs: ['English, French'] },
      }),
      context,
    );
    expect(fetches()).toBe(0);
    expect(result?.signal).toMatchObject({
      audioLanguages: ['en'],
      subtitleLanguages: ['en', 'fr'],
      confidence: 0.75,
    });
  });

  it('prefers the attributes the caller passes', async () => {
    const { stage } = setup();
    const result = await stage.evaluate(release({ detailsUrl: undefined }), {
      ...context,
      indexer: { categories: [], attributes: { language: ['ja'] } },
    });
    expect(result?.signal?.audioLanguages).toEqual(['ja']);
  });

  it("reads Nyaa's Raw anime category as Japanese", async () => {
    const { stage } = setup();
    const result = await stage.evaluate(
      release({ detailsUrl: undefined, categories: [1_000_000_014] }),
      context,
    );
    expect(result?.signal).toMatchObject({ audioLanguages: ['ja'], confidence: 0.6 });
  });

  it("reads Nyaa's English-translated category as English subtitles only", async () => {
    const { stage } = setup();
    const result = await stage.evaluate(
      release({ detailsUrl: undefined, categories: [1_000_000_012] }),
      context,
    );
    expect(result?.signal).toMatchObject({
      audioLanguages: [],
      subtitleLanguages: ['en'],
      confidence: 0.5,
    });
  });

  it('says nothing about other categories', async () => {
    const { stage } = setup();
    for (const id of [1_000_000_013, 5070]) {
      const result = await stage.evaluate(
        release({ detailsUrl: undefined, categories: [id] }),
        context,
      );
      expect(result).toBeUndefined();
    }
  });

  it('lowers its confidence when the page and the attributes disagree', async () => {
    const { stage } = setup(fixture('nyaasi-labelled.html'));
    const result = await stage.evaluate(
      release({ categories: [1_000_000_012], attributes: { language: ['Spanish'] } }),
      context,
    );
    expect(result?.signal?.audioLanguages).toEqual(['ja', 'en']);
    expect(result?.signal?.confidence).toBeCloseTo(0.68);
    expect(result?.signal?.reasons).toHaveLength(3);
    expect(result?.signal?.reasons[1]).toMatch(/disagrees/);
  });

  it('carries on without category names when the indexer cannot give them', async () => {
    const { stage, provider } = setup();
    provider.fail('getCapabilities', new PluginError('unreachable', 'down'));
    const result = await stage.evaluate(
      release({ detailsUrl: undefined, categories: [1_000_000_014] }),
      context,
    );
    expect(result).toBeUndefined();
  });

  it('says nothing when the indexer has gone', async () => {
    const stage = new IndexerMetadataStage({ provider: () => undefined, now });
    expect(await stage.evaluate(release(), context)).toBeUndefined();
  });
});

describe('IndexerMetadataStage fetching', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches a page once per release', async () => {
    const { stage, fetches } = setup(fixture('nekobt.html'));
    const one = release();
    await Promise.all([stage.evaluate(one, context), stage.evaluate(one, context)]);
    await stage.evaluate(one, context);
    expect(fetches()).toBe(1);
    await stage.evaluate(release(), context);
    expect(fetches()).toBe(2);
  });

  it('forgets the oldest page past the cache size', async () => {
    const { stage, fetches } = setup(fixture('nekobt.html'), { cacheSize: 1 });
    const [one, two] = [release(), release()];
    await stage.evaluate(one, context);
    await stage.evaluate(two, context);
    await stage.evaluate(one, context);
    expect(fetches()).toBe(3);
  });

  it('spaces out pages from one indexer', async () => {
    vi.useFakeTimers();
    const { stage, provider, fetches } = setup(fixture('nekobt.html'), { minIntervalMs: 2000 });
    const all = Promise.all([1, 2, 3].map(() => stage.evaluate(release(), context)));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetches()).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetches()).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    await all;
    expect(fetches()).toBe(3);
    expect(provider.calls.filter((call) => call.method === 'fetchDetails')).toHaveLength(3);
  });

  it('treats a missing page as no page, and caches that', async () => {
    const { stage, fetches } = setup();
    const one = release({ attributes: { language: ['English'] } });
    expect((await stage.evaluate(one, context))?.signal?.audioLanguages).toEqual(['en']);
    await stage.evaluate(one, context);
    expect(fetches()).toBe(1);
  });

  it('throws other failures and tries again next time', async () => {
    const { stage, provider, fetches } = setup(fixture('nekobt.html'));
    provider.fail('fetchDetails', new PluginError('rate_limited', 'slow down'));
    const one = release();
    await expect(stage.evaluate(one, context)).rejects.toThrow('slow down');
    provider.recover('fetchDetails');
    expect((await stage.evaluate(one, context))?.signal).toBeDefined();
    expect(fetches()).toBe(2);
  });

  it('stops when aborted', async () => {
    const { stage, fetches } = setup(fixture('nekobt.html'));
    const controller = new AbortController();
    controller.abort(new Error('stop'));
    await expect(stage.evaluate(release(), context, { signal: controller.signal })).rejects.toThrow(
      'stop',
    );
    expect(fetches()).toBe(0);
  });
});

describe('IndexerMetadataStage in the pipeline', () => {
  class Store {
    readonly verdicts = new Map<ReleaseId, LanguageVerdict>();
    getVerdict(id: ReleaseId) {
      return this.verdicts.get(id);
    }
    saveVerdict(id: ReleaseId, verdict: LanguageVerdict) {
      this.verdicts.set(id, verdict);
      return true;
    }
  }

  const nameStage = (confidence: number) =>
    new FakeLanguageStage({
      id: 'release_name',
      costTier: 0,
      result: {
        signal: {
          stage: 'release_name',
          audioLanguages: ['ja'] as never,
          subtitleLanguages: [],
          confidence,
          reasons: ['The name says so'],
          checkedAt: at,
        },
      },
    });

  const judge = (stage: IndexerMetadataStage, confidence: number) =>
    new LanguagePipeline({ stages: [stage, nameStage(confidence)], store: new Store(), now }).judge(
      release(),
      { title: context.title, preference: context.preference },
    );

  it('fetches nothing when stage 1 is sure', async () => {
    const { stage, provider } = setup(fixture('nekobt.html'));
    const verdict = await judge(stage, 0.95);
    expect(provider.calls).toEqual([]);
    expect(verdict?.decidingStage).toBe('release_name');
  });

  it('runs second while stage 1 is unsure', async () => {
    const { stage, fetches } = setup(fixture('nekobt.html'));
    const verdict = await judge(stage, 0.4);
    expect(fetches()).toBe(1);
    expect(verdict).toMatchObject({
      decidingStage: 'indexer_metadata',
      audioLanguages: ['ja', 'en'],
    });
  });
});
