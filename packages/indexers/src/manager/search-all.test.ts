import {
  IndexerIdSchema,
  PluginError,
  type IndexerCapabilities,
  type IndexerQuery,
  type IndexerResult,
} from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dedupe, searchAll, supports, type IndexerOutcome } from './search-all.js';

const idOf = (n: number) =>
  IndexerIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);

const caps = (...mediaTypes: IndexerCapabilities['categories'][number]['mediaTypes'][]) => ({
  categories: mediaTypes.map((types, index) => ({
    id: 2000 + index,
    name: 'Films',
    mediaTypes: types,
    platforms: [],
  })),
  filmIds: [],
  episodeIds: [],
});

const result = (n: number, fields: Partial<IndexerResult> = {}): IndexerResult => ({
  releaseName: `Release.${String(n)}`,
  indexerId: idOf(n),
  downloadUrl: `https://site.example/${String(n)}.torrent`,
  sizeBytes: 1000,
  categories: [2000],
  attributes: {},
  ...fields,
});

const film: IndexerQuery = { mediaType: 'film', kind: 'text', text: 'Heat' };

const fake = (n: number, results: IndexerResult[] = [], capabilities = caps(['film'])) =>
  new FakeIndexerProvider({ indexerId: idOf(n), capabilities, results });

/** A provider whose searches wait until they are aborted. */
const hanging = (n: number) => {
  const provider = fake(n);
  const signals: AbortSignal[] = [];
  vi.spyOn(provider, 'search').mockImplementation(
    (_query, options) =>
      new Promise((_resolve, reject) => {
        const signal = options?.signal;
        if (!signal) return;
        signals.push(signal);
        signal.addEventListener('abort', () => {
          reject(signal.reason as Error);
        });
      }),
  );
  return { provider, signals };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('searchAll', () => {
  it('searches every provider that supports the query, and keeps the first of each torrent', async () => {
    const hash = 'a'.repeat(40);
    const first = fake(1, [result(1, { infoHash: hash }), result(2)]);
    const second = fake(2, [result(3, { infoHash: hash.toUpperCase() }), result(2), result(4)]);
    const series = fake(3, [result(5)], caps(['series']));
    const outcomes: IndexerOutcome[] = [];
    const found = await searchAll([first, second, series], film, {
      onOutcome: (outcome) => outcomes.push(outcome),
    });
    expect(found.results.map(({ releaseName }) => releaseName)).toEqual([
      'Release.1',
      'Release.2',
      'Release.4',
    ]);
    expect(found.searched).toEqual([idOf(1), idOf(2)]);
    expect(found.errors).toEqual([]);
    expect(series.calls.map(({ method }) => method)).toEqual(['getCapabilities']);
    expect(outcomes).toEqual(
      expect.arrayContaining([
        { indexerId: idOf(1), status: 'done', resultCount: 2 },
        { indexerId: idOf(3), status: 'skipped' },
      ]),
    );
  });

  it('returns what it found, with each failure as a PluginError', async () => {
    const working = fake(1, [result(1)]);
    const refused = fake(2);
    refused.fail('search', new PluginError('auth', 'the API key was refused'));
    const broken = fake(3);
    broken.fail('getCapabilities', new TypeError('oops'));
    const found = await searchAll([working, refused, broken], film);
    expect(found.results).toHaveLength(1);
    expect(
      found.errors.map(({ indexerId, error }) => [indexerId, error.kind, error.message]),
    ).toEqual([
      [idOf(2), 'auth', 'the API key was refused'],
      [idOf(3), 'bad_response', 'the indexer failed in an unexpected way'],
    ]);
  });

  it('gives each indexer its own timeout', async () => {
    vi.useFakeTimers();
    const slow = hanging(2);
    const searching = searchAll([fake(1, [result(1)]), slow.provider], film, { timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(5000);
    const found = await searching;
    expect(found.results).toHaveLength(1);
    expect(found.errors[0]?.error).toMatchObject({ kind: 'unreachable' });
    expect(slow.signals[0]?.aborted).toBe(true);
  });

  it('stops waiting at the timeout even if a provider ignores its signal', async () => {
    vi.useFakeTimers();
    const deaf = fake(1);
    vi.spyOn(deaf, 'search').mockReturnValue(new Promise(() => undefined));
    const searching = searchAll([deaf], film, { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await searching).errors[0]?.error.kind).toBe('unreachable');
  });

  it('cancels every call when the search is cancelled', async () => {
    const a = hanging(1);
    const b = hanging(2);
    const controller = new AbortController();
    const outcomes: unknown[] = [];
    const searching = searchAll([a.provider, b.provider], film, {
      signal: controller.signal,
      onOutcome: (outcome) => outcomes.push(outcome),
    });
    await vi.waitFor(() => {
      expect(a.signals.length + b.signals.length).toBe(2);
    });
    const reason = new Error('the user left');
    controller.abort(reason);
    await expect(searching).rejects.toBe(reason);
    expect([...a.signals, ...b.signals].every((signal) => signal.aborted)).toBe(true);
    expect(outcomes).toEqual([]);
  });

  it('asks nobody when cancelled before it starts', async () => {
    const provider = fake(1);
    await expect(searchAll([provider], film, { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(provider.calls).toEqual([]);
  });
});

describe('supports', () => {
  it('matches the media type, and the platform for games', () => {
    const games = {
      categories: [{ id: 1, name: 'Switch', mediaTypes: ['game'], platforms: ['switch'] }],
      filmIds: [],
      episodeIds: [],
    } satisfies IndexerCapabilities;
    const query = { mediaType: 'game', kind: 'text', text: 'Zelda' } as const;
    expect(supports(games, query)).toBe(true);
    expect(supports(games, { ...query, platform: 'switch' })).toBe(true);
    expect(supports(games, { ...query, platform: 'ps2' })).toBe(false);
    expect(supports(games, film)).toBe(false);
  });

  it('matches the categories a query names, whatever they are for', () => {
    const games = {
      categories: [{ id: 1, name: 'Switch', mediaTypes: ['game'], platforms: ['switch'] }],
      filmIds: [],
      episodeIds: [],
    } satisfies IndexerCapabilities;
    const query = { mediaType: 'game', kind: 'text', text: 'Zelda', platform: 'ps2' } as const;
    expect(supports(games, { ...query, categories: [1] })).toBe(true);
    expect(supports(games, { ...query, platform: 'switch', categories: [2] })).toBe(false);
  });
});

describe('dedupe', () => {
  it('falls back to the download link without an info hash', () => {
    expect(dedupe([result(1), result(1, { releaseName: 'Other' }), result(2)])).toHaveLength(2);
  });
});
