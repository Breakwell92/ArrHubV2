import { IndexerIdSchema, InfoHashSchema, PluginError } from '@arrhub/contracts';
import type {
  InfoHash,
  LanguageStageContext,
  LanguageStageRelease,
  LanguageVerdict,
  ReleaseId,
  TorrentSource,
} from '@arrhub/contracts';
import { FakeDownloadClient, FakeLanguageStage } from '@arrhub/contracts/fakes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguagePipeline } from '../../pipeline/pipeline.js';
import { fileListTag, TorrentFileListStage, type FileListStageOptions } from './filelist-stage.js';

const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);
const indexerId = IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01');

let count = 0;
function release(): LanguageStageRelease & { hash: InfoHash } {
  count += 1;
  return {
    id: `0b5c3a52-8d0c-4c4e-9f0e-${String(count).padStart(12, '0')}` as ReleaseId,
    parsed: {} as LanguageStageRelease['parsed'],
    releaseName: '[ExampleSubs] Sintel (01-03)',
    indexerId,
    sizeBytes: 1,
    categories: [],
    attributes: {},
    createdAt: at,
    hash: InfoHashSchema.parse(count.toString(16).padStart(40, 'a')),
  };
}

const magnet = (hash: InfoHash): TorrentSource => ({
  kind: 'magnet',
  magnetUri: `magnet:?xt=urn:btih:${hash}`,
});

const context: LanguageStageContext = {
  title: { mediaType: 'anime', title: 'Sintel' },
  preference: 'english_preferred',
  expectedEpisodes: 3,
  signals: [],
  findings: {},
};

const dubbed = [
  { path: 'Sintel/Eng Dub/01.mkv', sizeBytes: 100 },
  { path: 'Sintel/Eng Dub/02.mkv', sizeBytes: 100 },
  { path: 'Sintel/Eng Dub/03.mkv', sizeBytes: 100 },
];

function setup(options: Partial<FileListStageOptions> = {}) {
  const client = new FakeDownloadClient();
  const sources = new Map<ReleaseId, InfoHash>();
  const stage = new TorrentFileListStage({
    client: () => client,
    torrent: (r) => {
      const hash = sources.get(r.id);
      return Promise.resolve(hash === undefined ? undefined : magnet(hash));
    },
    now,
    ...options,
  });
  const make = () => {
    const made = release();
    sources.set(made.id, made.hash);
    return made;
  };
  const calls = (method: string) => client.calls.filter((call) => call.method === method);
  return { client, stage, make, calls };
}

describe('TorrentFileListStage', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('adds the torrent stopped, reads its files, then removes it', async () => {
    const { client, stage, make, calls } = setup();
    const r = make();
    client.setFiles(r.hash, dubbed);
    const result = await stage.evaluate(r, context);

    expect(calls('add')[0]?.args[0]).toEqual({
      source: magnet(r.hash),
      mode: 'metadata_only',
      tags: [fileListTag],
    });
    expect(calls('remove').map((call) => call.args)).toEqual([[r.hash, { deleteData: true }]]);
    expect(result?.signal).toMatchObject({
      stage: 'file_list',
      audioLanguages: ['en'],
      subtitleLanguages: [],
      confidence: 0.85,
      checkedAt: at,
    });
    expect(result?.signal?.evidence).toContain('Sintel/Eng Dub/01.mkv');
    expect(result?.findings?.files).toHaveLength(3);
  });

  it('waits for metadata that comes later', async () => {
    const { client, stage, make } = setup();
    const r = make();
    const work = stage.evaluate(r, context);
    await vi.advanceTimersByTimeAsync(3000);
    client.setFiles(r.hash, dubbed);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await work)?.signal?.audioLanguages).toEqual(['en']);
  });

  it('returns the files without a signal when they say nothing', async () => {
    const { client, stage, make } = setup();
    const r = make();
    client.setFiles(r.hash, [{ path: 'Sintel.mkv', sizeBytes: 1 }]);
    const result = await stage.evaluate(r, context);
    expect(result?.signal).toBeUndefined();
    expect(result?.findings?.files?.map((file) => file.path)).toEqual(['Sintel.mkv']);
  });

  it('says nothing without a client or a torrent', async () => {
    const none = new TorrentFileListStage({
      client: () => undefined,
      torrent: () => Promise.reject(new Error('not asked')),
    });
    expect(await none.evaluate(release(), context)).toBeUndefined();

    const { stage, calls } = setup();
    expect(await stage.evaluate(release(), context)).toBeUndefined();
    expect(calls('add')).toEqual([]);
  });

  it('never removes a torrent that was already in the client', async () => {
    const { client, stage, make, calls } = setup();
    const r = make();
    await client.add({ source: magnet(r.hash), mode: 'start', tags: [] });
    client.setFiles(r.hash, dubbed);
    expect((await stage.evaluate(r, context))?.signal).toBeDefined();
    expect(calls('remove')).toEqual([]);
  });

  it('gives up after the timeout, removes the torrent and throws PluginError', async () => {
    const { stage, make, calls } = setup({ timeoutMs: () => 5000 });
    const r = make();
    const work = stage.evaluate(r, context);
    const failed = expect(work).rejects.toThrow(PluginError);
    await vi.advanceTimersByTimeAsync(5000);
    await failed;
    await expect(work).rejects.toMatchObject({ kind: 'unreachable' });
    expect(calls('remove')).toHaveLength(1);
  });

  it('times out after 60 seconds by default', async () => {
    const { stage, make } = setup();
    let settled = false;
    const work = stage.evaluate(make(), context).finally(() => (settled = true));
    work.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(settled).toBe(true);
  });

  it('stops when the caller aborts, and removes the torrent', async () => {
    const { stage, make, calls } = setup();
    const controller = new AbortController();
    const work = stage.evaluate(make(), context, { signal: controller.signal });
    await vi.advanceTimersByTimeAsync(2000);
    controller.abort(new Error('stop'));
    await expect(work).rejects.toThrow('stop');
    expect(calls('remove')).toHaveLength(1);
  });

  it('looks inside two torrents at once by default', async () => {
    const { client, stage, make, calls } = setup();
    const [a, b, c] = [make(), make(), make()];
    const works = [a, b, c].map((r) => stage.evaluate(r, context));
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls('add')).toHaveLength(2);

    client.setFiles(a.hash, dubbed);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls('add')).toHaveLength(3);
    client.setFiles(b.hash, dubbed);
    client.setFiles(c.hash, dubbed);
    await vi.advanceTimersByTimeAsync(1000);
    for (const work of works) expect((await work)?.signal).toBeDefined();
  });

  it('counts the wait for a turn in the timeout', async () => {
    const { stage, make, calls } = setup({ concurrency: 1, timeoutMs: () => 5000 });
    const first = stage.evaluate(make(), context);
    const failed = [expect(first).rejects.toThrow(PluginError)];
    await vi.advanceTimersByTimeAsync(1000);
    const second = stage.evaluate(make(), context);
    failed.push(expect(second).rejects.toThrow(PluginError));
    await vi.advanceTimersByTimeAsync(4000);
    expect(calls('add')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all(failed);
    expect(calls('add')).toHaveLength(2);
    expect(calls('remove')).toHaveLength(2);
  });

  it('holds the torrent stopped for a grab that follows', async () => {
    const { client, stage, make, calls } = setup();
    const r = make();
    client.setFiles(r.hash, dubbed);
    stage.hold(r.id);
    await stage.evaluate(r, context);

    expect(calls('remove')).toEqual([]);
    const held = stage.take(r.id);
    expect(held?.infoHash).toBe(r.hash);
    expect(held?.files).toHaveLength(3);
    expect(stage.take(r.id)).toBeUndefined();
    expect((await client.listByTag(fileListTag))[0]?.status).toBe('paused');
  });

  it('removes a held torrent that is dropped, or not taken in time', async () => {
    const { client, stage, make, calls } = setup({ holdMs: 60_000 });
    const [a, b] = [make(), make()];
    for (const r of [a, b]) {
      client.setFiles(r.hash, dubbed);
      stage.hold(r.id);
      await stage.evaluate(r, context);
    }
    await stage.drop(a.id);
    expect(calls('remove').map((call) => call.args[0])).toEqual([a.hash]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls('remove').map((call) => call.args[0])).toEqual([a.hash, b.hash]);
    expect(stage.take(b.id)).toBeUndefined();
  });

  it('removes the torrent when the client fails', async () => {
    const { client, stage, make, calls } = setup();
    client.fail('getFiles', new PluginError('unreachable', 'down'));
    await expect(stage.evaluate(make(), context)).rejects.toThrow('down');
    expect(calls('remove')).toHaveLength(1);
  });
});

describe('TorrentFileListStage.sweep', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Holds each add's answer back until `release`, as a slow client would, with the torrent in. */
  function slowAdds(client: FakeDownloadClient) {
    const waiting: (() => void)[] = [];
    const add = client.add.bind(client);
    client.add = async (request, options) => {
      const added = await add(request, options);
      await new Promise<void>((resolve, reject) => {
        waiting.push(resolve);
        const signal = options?.signal;
        signal?.addEventListener('abort', () => {
          reject(signal.reason as Error);
        });
      });
      return added;
    };
    return () => {
      for (const resolve of waiting.splice(0)) resolve();
    };
  }

  /** A torrent left in the client by an earlier run, as after a crash. */
  const leftover = async (client: FakeDownloadClient, tags = [fileListTag]) => {
    const { hash } = release();
    await client.add({ source: magnet(hash), mode: 'metadata_only', tags });
    return hash;
  };

  const removed = (calls: (method: string) => { args: readonly unknown[] }[]) =>
    calls('remove').map((call) => call.args);

  it('removes leftovers with their data, and nothing without the tag', async () => {
    const { client, stage, calls } = setup();
    const [a, b] = [await leftover(client), await leftover(client)];
    const other = await leftover(client, ['arrhub-grab-1']);

    expect(await stage.sweep()).toEqual([a, b]);
    expect(removed(calls)).toEqual([
      [a, { deleteData: true }],
      [b, { deleteData: true }],
    ]);
    expect(await client.listByTag(fileListTag)).toEqual([]);
    expect((await client.listByTag('arrhub-grab-1')).map((t) => t.infoHash)).toEqual([other]);
  });

  it('does nothing without a client, and uses the sweep client when given one', async () => {
    const { client, stage, calls } = setup({ client: () => undefined });
    await leftover(client);
    expect(await stage.sweep()).toEqual([]);
    expect(calls('listByTag')).toEqual([]);

    const gated = setup({ client: () => undefined, sweepClient: () => client });
    expect(await gated.stage.sweep()).toHaveLength(1);
  });

  it('leaves a held torrent, and one handed over until the grace period passes', async () => {
    const { client, stage, make, calls } = setup({ graceMs: 120_000 });
    const [kept, taken] = [make(), make()];
    for (const r of [kept, taken]) {
      client.setFiles(r.hash, dubbed);
      stage.hold(r.id);
      await stage.evaluate(r, context);
    }
    stage.take(taken.id);
    expect(await stage.sweep()).toEqual([]);

    // The grab never took the tag off the one it was handed.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await stage.sweep()).toEqual([taken.hash]);
    expect(stage.take(kept.id)?.infoHash).toBe(kept.hash);
    expect(removed(calls)).toEqual([[taken.hash, { deleteData: true }]]);
  });

  it('never removes a torrent while the stage looks inside it', async () => {
    const { client, stage, make } = setup();
    const r = make();
    const work = stage.evaluate(r, context);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await stage.sweep()).toEqual([]);
    client.setFiles(r.hash, dubbed);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await work)?.signal).toBeDefined();
  });

  it('never removes a torrent whose add has not answered yet', async () => {
    const { client, stage, make, calls } = setup();
    const answer = slowAdds(client);
    const r = make();
    client.setFiles(r.hash, dubbed);
    const work = stage.evaluate(r, context);
    await vi.advanceTimersByTimeAsync(0);
    expect((await client.listByTag(fileListTag)).map((t) => t.infoHash)).toEqual([r.hash]);

    expect(await stage.sweep()).toEqual([]);
    answer();
    expect((await work)?.signal).toBeDefined();
    expect(removed(calls)).toEqual([[r.hash, { deleteData: true }]]);
  });

  it('removes a torrent whose add was aborted, once no add is running', async () => {
    const { client, stage, make } = setup();
    slowAdds(client);
    const r = make();
    const controller = new AbortController();
    const work = stage.evaluate(r, context, { signal: controller.signal });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort(new Error('stop'));
    await expect(work).rejects.toThrow('stop');

    // The client added it all the same, and the stage never learned its hash.
    expect(await stage.sweep()).toEqual([r.hash]);
  });

  it('removes a leftover seen while adds run once the grace period has passed', async () => {
    const { client, stage, make } = setup({ graceMs: 120_000 });
    const old = await leftover(client);
    const answer = slowAdds(client);
    const [a, b] = [make(), make()];
    client.setFiles(a.hash, dubbed);
    client.setFiles(b.hash, dubbed);

    const first = stage.evaluate(a, context);
    await vi.advanceTimersByTimeAsync(0);
    expect(await stage.sweep()).toEqual([]);
    answer();
    await first;

    // An add that times out leaves its torrent behind, untracked, like the leftover.
    const second = stage.evaluate(b, context);
    const failed = expect(second).rejects.toThrow(PluginError);
    await vi.advanceTimersByTimeAsync(120_000);
    await failed;

    // Another add is running at the next sweep: only the leftover has waited out the grace period.
    const c = make();
    client.setFiles(c.hash, dubbed);
    const third = stage.evaluate(c, context);
    await vi.advanceTimersByTimeAsync(0);
    expect(await stage.sweep()).toEqual([old]);
    answer();
    await third;
    expect(await stage.sweep()).toEqual([b.hash]);
  });

  it('shares a sweep that is already running', async () => {
    const { client, stage, calls } = setup();
    await leftover(client);
    const [one, two] = [stage.sweep(), stage.sweep()];
    expect(await one).toEqual(await two);
    expect(calls('listByTag')).toHaveLength(1);
  });

  it('leaves a torrent it fails to remove for the next sweep', async () => {
    const { client, stage } = setup();
    const hash = await leftover(client);
    client.fail('remove', new PluginError('unreachable', 'down'));
    expect(await stage.sweep()).toEqual([]);
    client.recover('remove');
    expect(await stage.sweep()).toEqual([hash]);
  });
});

describe('TorrentFileListStage in the pipeline', () => {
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
          audioLanguages: ['en'] as never,
          subtitleLanguages: [],
          confidence,
          reasons: ['The name says so'],
          checkedAt: at,
        },
      },
    });

  function judge(confidence: number) {
    const { client, stage, make, calls } = setup();
    const r = make();
    client.setFiles(r.hash, dubbed);
    const store = new Store();
    const pipeline = new LanguagePipeline({ stages: [stage, nameStage(confidence)], store, now });
    const { title, preference } = context;
    return { calls, verdict: pipeline.judge(r, { title, preference, expectedEpisodes: 3 }) };
  }

  it('adds nothing when the cheaper stages are sure', async () => {
    const { calls, verdict } = judge(0.95);
    expect((await verdict)?.decidingStage).toBe('release_name');
    expect(calls('add')).toEqual([]);
  });

  it('settles the verdict when the cheaper stages are unsure', async () => {
    const { calls, verdict } = judge(0.5);
    expect(await verdict).toMatchObject({ decidingStage: 'file_list', confidence: 0.85 });
    expect(calls('add')).toHaveLength(1);
  });
});
