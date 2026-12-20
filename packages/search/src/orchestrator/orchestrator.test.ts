import { randomUUID } from 'node:crypto';
import {
  AttentionItemSchema,
  GrabSchema,
  IndexerIdSchema,
  PluginError,
  ReleasePickSchema,
  ReleaseSchema,
  ShortlistSchema,
  TitleSchema,
} from '@arrhub/contracts';
import type {
  AttentionItem,
  Grab,
  IndexerResult,
  ParsedRelease,
  QualityProfile,
  Release,
  ReleasePick,
  ServerEvent,
  Shortlist,
  Title,
} from '@arrhub/contracts';
import {
  createFakeMediaTypeModule,
  FakeDownloadClient,
  FakeIndexerProvider,
  FakeReleaseParser,
} from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultProfiles } from '../quality/defaults.js';
import { grabTag, SearchOrchestrator } from './orchestrator.js';
import { rulePick } from './pick.js';
import type { PickInput, PickStep } from './pick.js';
import type { FanOut, OrchestratorStore } from './ports.js';

const now = () => new Date('2026-12-20T12:00:00.000Z');
const stamp = () => now().toISOString();
const gb = 1024 ** 3;

/** The repositories the orchestrator uses, in memory. */
class MemoryStore implements OrchestratorStore {
  readonly titleRows = new Map<string, Title>();
  readonly releaseRows: Release[] = [];
  readonly shortlistRows: Shortlist[] = [];
  readonly pickRows: ReleasePick[] = [];
  readonly grabRows: Grab[] = [];
  readonly attentionRows: AttentionItem[] = [];
  readonly profiles: QualityProfile[] = defaultProfiles('film').map((profile) => ({
    ...profile,
    id: randomUUID() as QualityProfile['id'],
    createdAt: stamp(),
    updatedAt: stamp(),
  }));

  titles = {
    get: (id: string) => this.titleRows.get(id),
    list: ({ mediaType, monitored }: { mediaType?: string; monitored?: boolean } = {}) =>
      [...this.titleRows.values()].filter(
        (t) =>
          (mediaType === undefined || t.mediaType === mediaType) &&
          (monitored === undefined || t.monitored === monitored),
      ),
  };
  seasons = { get: () => undefined };
  episodes = { listByTitle: () => [] };
  files = { listByTitle: () => [] };
  qualityProfiles = {
    get: (id: string) => this.profiles.find((p) => p.id === id),
    list: () => this.profiles,
  };
  indexers = { get: () => undefined };
  blocklist = { list: () => [] };
  releases = {
    record: (seen: Omit<Release, 'id' | 'createdAt'>) => {
      const known = this.releaseRows.find((r) => r.downloadUrl === seen.downloadUrl);
      if (known) return known;
      const release = ReleaseSchema.parse({ ...seen, id: randomUUID(), createdAt: stamp() });
      this.releaseRows.push(release);
      return release;
    },
  };
  shortlists = {
    create: (input: Omit<Shortlist, 'id' | 'createdAt'>) => {
      const row = ShortlistSchema.parse({ ...input, id: randomUUID(), createdAt: stamp() });
      this.shortlistRows.push(row);
      return row;
    },
  };
  picks = {
    create: (input: Omit<ReleasePick, 'id' | 'createdAt'>) => {
      const row = ReleasePickSchema.parse({ ...input, id: randomUUID(), createdAt: stamp() });
      this.pickRows.push(row);
      return row;
    },
  };
  grabs = {
    create: (input: Omit<Grab, 'id' | 'createdAt' | 'updatedAt'>) => {
      const row = GrabSchema.parse({
        ...input,
        id: randomUUID(),
        createdAt: stamp(),
        updatedAt: stamp(),
      });
      this.grabRows.push(row);
      return row;
    },
    update: (id: string, patch: Partial<Grab>) => {
      const index = this.grabRows.findIndex((g) => g.id === id);
      const row = GrabSchema.parse({ ...this.grabRows[index], ...patch });
      this.grabRows[index] = row;
      return row;
    },
    list: ({ titleId }: { titleId?: string } = {}) =>
      this.grabRows.filter((g) => titleId === undefined || g.titleId === titleId),
  };
  downloads = { list: () => [] };
  attention = {
    create: (input: object) => {
      const row = AttentionItemSchema.parse({
        ...input,
        id: randomUUID(),
        resolved: false,
        createdAt: stamp(),
        updatedAt: stamp(),
      });
      this.attentionRows.push(row);
      return row;
    },
    update: (id: string, patch: object) => {
      const index = this.attentionRows.findIndex((a) => a.id === id);
      const row = AttentionItemSchema.parse({ ...this.attentionRows[index], ...patch });
      this.attentionRows[index] = row;
      return row;
    },
    listOpen: (titleId?: string) =>
      this.attentionRows.filter(
        (a) => !a.resolved && (titleId === undefined || a.titleId === titleId),
      ),
    countOpen: () => this.attentionRows.filter((a) => !a.resolved).length,
  };

  addFilm(changes: Partial<Title> = {}): Title {
    const title = TitleSchema.parse({
      id: randomUUID(),
      mediaType: 'film',
      title: 'Heat',
      year: 1995,
      runtimeMinutes: 170,
      overview: 'A secret overview from the metadata provider',
      alternativeTitles: [],
      externalIds: { tmdb: 'tmdb-949' },
      monitored: true,
      waitForMatch: false,
      createdAt: stamp(),
      updatedAt: stamp(),
      ...changes,
    });
    this.titleRows.set(title.id, title);
    return title;
  }
}

const parsedAs = (title: string, quality: string): Partial<ParsedRelease> => ({
  title,
  quality,
  releaseGroup: 'GRP',
});

const parser = new FakeReleaseParser({
  'Heat.1995.1080p.BluRay-GRP': parsedAs('Heat', 'Bluray-1080p'),
  'Heat.1995.1080p.WEB-DL-GRP': parsedAs('Heat', 'WEBDL-1080p'),
  'Heat.1995.2160p.REMUX-GRP': parsedAs('Heat', 'Remux-2160p'),
  'Heat.1995.720p.WEB-DL-GRP': parsedAs('Heat', 'WEBDL-720p'),
  'Heat.1995.1080p.HUGE-GRP': parsedAs('Heat', 'WEBDL-1080p'),
  'Cold.1995.1080p.BluRay-GRP': parsedAs('Cold', 'Bluray-1080p'),
});

const indexerA = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a');
const indexerB = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000b');

const result = (releaseName: string, sizeGb: number, seeders = 50): IndexerResult => {
  const hash = Buffer.from(releaseName).toString('hex').padEnd(40, '0').slice(0, 40);
  return {
    releaseName,
    indexerId: indexerA,
    downloadUrl: `magnet:?xt=urn:btih:${hash}`,
    sizeBytes: Math.round(sizeGb * gb),
    seeders,
    categories: [2000],
    attributes: {},
  };
};

const capabilities = {
  categories: [{ id: 2000, name: 'Movies', mediaTypes: ['film' as const], platforms: [] }],
  filmIds: [],
  episodeIds: [],
};

/** A fan-out like searchAll, without its timeouts. */
const fanOut: FanOut = async (providers, query, { signal, onOutcome }) => {
  const results: IndexerResult[] = [];
  for (const provider of providers) {
    try {
      const found = await provider.search(query, signal ? { signal } : {});
      results.push(...found);
      onOutcome?.({ indexerId: provider.indexerId, status: 'done' });
    } catch (error) {
      onOutcome?.({ indexerId: provider.indexerId, status: 'failed', error: error as Error });
    }
  }
  return { results };
};

const adds = (client: FakeDownloadClient) =>
  client.calls.filter(({ method }) => method === 'add').map(({ args }) => args);

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const setUp = (
  options: { results?: IndexerResult[]; pick?: PickStep; vpn?: boolean; failing?: boolean } = {},
) => {
  const store = new MemoryStore();
  const client = new FakeDownloadClient();
  const events: ServerEvent[] = [];
  const results = options.results ?? [
    result('Heat.1995.1080p.BluRay-GRP', 12),
    result('Heat.1995.1080p.WEB-DL-GRP', 6, 200),
    result('Heat.1995.720p.WEB-DL-GRP', 3),
    result('Cold.1995.1080p.BluRay-GRP', 10),
  ];
  const providers = [new FakeIndexerProvider({ indexerId: indexerA, capabilities, results })];
  if (options.failing) {
    const failing = new FakeIndexerProvider({ indexerId: indexerB, capabilities });
    failing.fail('search', new PluginError('unreachable', 'no answer within 60s'));
    providers.push(failing);
  }
  const module = createFakeMediaTypeModule({ parser });
  const vpnChecks: number[] = [];
  const orchestrator = new SearchOrchestrator({
    modules: { get: (id) => (id === 'film' ? module : undefined), list: () => [module] },
    indexers: { list: () => providers },
    fanOut,
    store,
    downloads: {
      client: () => client,
      beforeGrab: () => {
        vpnChecks.push(1);
        return Promise.resolve(
          options.vpn === false ? { ok: false, message: 'wg0 is down' } : { ok: true },
        );
      },
      category: (mediaType) => `arrhub-${mediaType}s`,
    },
    pick: options.pick ?? rulePick(),
    events: { publish: (event) => events.push(event) },
    now,
  });
  cleanups.push(() => orchestrator.close());
  return { store, client, events, orchestrator, vpnChecks };
};

const settle = async (orchestrator: SearchOrchestrator, id: string) => {
  await vi.waitFor(() => {
    expect(orchestrator.getSearch(id)?.status).toBe('done');
  });
  return orchestrator.getSearch(id);
};

describe('interactive search', () => {
  it('returns the shortlist, the rejected releases and each indexer that failed', async () => {
    const { store, events, orchestrator } = setUp({ failing: true });
    const title = store.addFilm();
    const started = orchestrator.startInteractive({ titleId: title.id });
    expect(started).toMatchObject({ status: 'running', titleId: title.id, entries: [] });

    const search = await settle(orchestrator, started.id);
    const name = (id: string) => store.releaseRows.find((r) => r.id === id)?.releaseName;
    expect(search?.entries.map((e) => name(e.releaseId))).toEqual([
      'Heat.1995.1080p.BluRay-GRP',
      'Heat.1995.1080p.WEB-DL-GRP',
    ]);
    expect(search?.rejected.map((r) => [name(r.releaseId), r.code])).toEqual([
      ['Cold.1995.1080p.BluRay-GRP', 'wrong_title'],
      ['Heat.1995.720p.WEB-DL-GRP', 'quality'],
    ]);
    expect(search?.indexers).toEqual([
      { indexerId: indexerA, name: indexerA, status: 'done' },
      { indexerId: indexerB, name: indexerB, status: 'failed', error: 'no answer within 60s' },
    ]);
    // V2's own pick, and every release without its link.
    expect(search?.pick).toMatchObject({
      pickedBy: 'rules',
      releaseId: search?.entries[0]?.releaseId,
    });
    expect(search?.releases).toHaveLength(4);
    expect(JSON.stringify(search?.releases)).not.toContain('magnet:');
    expect(search?.releases.some((r) => r.maxSizeBytes !== undefined)).toBe(true);
    expect(events).toContainEqual({ type: 'search_progress', searchId: started.id });
    expect(store.shortlistRows).toHaveLength(1);
  });

  it('answers not found for an unknown title or episode', () => {
    const { store, orchestrator } = setUp();
    expect(() => orchestrator.startInteractive({ titleId: randomUUID() as Title['id'] })).toThrow(
      'No such title',
    );
    const title = store.addFilm();
    expect(() =>
      orchestrator.startInteractive({ titleId: title.id, episodeId: randomUUID() as never }),
    ).toThrow('No such episode');
  });

  it('grabs a manual choice, and records it as feedback', async () => {
    const { store, client, events, orchestrator, vpnChecks } = setUp();
    const title = store.addFilm();
    const { id } = orchestrator.startInteractive({ titleId: title.id });
    const search = await settle(orchestrator, id);
    const second = search?.entries[1]?.releaseId;
    if (!second) throw new Error('no second entry');

    const grab = await orchestrator.grabFromSearch(id, second);
    expect(grab).toMatchObject({ titleId: title.id, releaseId: second, status: 'sent' });
    expect(grab).not.toHaveProperty('magnetUri');
    expect(vpnChecks).toHaveLength(1);
    expect(adds(client)).toEqual([
      [
        expect.objectContaining({
          mode: 'start',
          category: 'arrhub-films',
          tags: [grabTag(grab.id)],
        }),
      ],
    ]);
    expect(store.pickRows).toEqual([
      expect.objectContaining({
        pickedBy: 'user',
        releaseId: second,
        shortlistId: store.shortlistRows[0]?.id,
        reason: 'Chosen in an interactive search: number 2 of 2',
      }),
    ]);
    expect(events).toContainEqual({ type: 'grab', grab });

    await expect(orchestrator.grabFromSearch(id, second)).rejects.toMatchObject({
      kind: 'conflict',
    });
    await expect(orchestrator.grabFromSearch(randomUUID(), second)).rejects.toMatchObject({
      kind: 'not_found',
    });
  });

  it('sends nothing when the VPN check fails', async () => {
    const { store, client, orchestrator } = setUp({ vpn: false });
    const title = store.addFilm();
    const { id } = orchestrator.startInteractive({ titleId: title.id });
    const search = await settle(orchestrator, id);
    const first = search?.entries[0]?.releaseId;
    if (!first) throw new Error('no entry');
    await expect(orchestrator.grabFromSearch(id, first)).rejects.toMatchObject({
      kind: 'vpn',
      message: 'wg0 is down',
    });
    expect(adds(client)).toEqual([]);
    expect(store.grabRows).toEqual([]);
    expect(store.pickRows).toEqual([]);
  });
});

describe('automatic search', () => {
  it('grabs the top rule score', async () => {
    const { store, client, orchestrator } = setUp();
    const title = store.addFilm();
    const outcome = await orchestrator.automatic({ titleId: title.id });
    expect(outcome).toMatchObject({ outcome: 'grabbed', grab: { status: 'sent' } });
    expect(store.pickRows).toEqual([
      expect.objectContaining({ pickedBy: 'rules', shortlistId: store.shortlistRows[0]?.id }),
    ]);
    expect(adds(client)).toHaveLength(1);
  });

  it('gives the pick step release data only', async () => {
    const seen: PickInput[] = [];
    const pick: PickStep = {
      pick: (input) => {
        seen.push(input);
        return Promise.resolve({ action: 'ask', kind: 'approval_required', reason: 'Asking' });
      },
    };
    const { store, orchestrator } = setUp({ pick });
    const title = store.addFilm({ title: 'Heat', originalTitle: 'Heat (Original)' });
    await orchestrator.automatic({ titleId: title.id });
    const text = JSON.stringify(seen);
    expect(seen[0]?.candidates).toHaveLength(2);
    expect(text).not.toContain('secret overview');
    expect(text).not.toContain('Heat (Original)');
    expect(text).not.toContain(title.id);
    // A plain number could turn up in a size or a date, so the id is made unmistakable.
    expect(text).not.toContain('tmdb-949');
  });

  it('adds the shortlist to Needs attention when auto-pick is off', async () => {
    const { store, client, events, orchestrator } = setUp({
      pick: rulePick({ autoPickClosest: () => false }),
    });
    const title = store.addFilm();
    expect(await orchestrator.automatic({ titleId: title.id })).toEqual({
      outcome: 'needs_attention',
    });
    expect(store.attentionRows).toEqual([
      expect.objectContaining({ kind: 'approval_required', titleId: title.id }),
    ]);
    expect(store.attentionRows[0]?.offers).toHaveLength(2);
    expect(adds(client)).toEqual([]);
    const added = events.find((event) => event.type === 'attention_added');
    expect(added).toMatchObject({ openCount: 1, item: { titleName: 'Heat' } });
  });

  it('offers the two nearest when nothing passes, and grabs nothing', async () => {
    const { store, client, orchestrator } = setUp({
      results: [result('Heat.1995.1080p.HUGE-GRP', 80), result('Heat.1995.720p.WEB-DL-GRP', 3)],
    });
    const title = store.addFilm();
    expect(await orchestrator.automatic({ titleId: title.id })).toEqual({
      outcome: 'needs_attention',
    });
    const [item] = store.attentionRows;
    expect(item).toMatchObject({ kind: 'nothing_meets_requirements' });
    expect(item?.offers).toHaveLength(2);
    expect(item?.offers.every((offer) => !offer.meetsRequirements)).toBe(true);
    expect(adds(client)).toEqual([]);

    // Searching again refreshes the same item.
    await orchestrator.automatic({ titleId: title.id });
    expect(store.attentionRows).toHaveLength(1);
  });

  it('keeps searching, without asking, for a title that waits for a match', async () => {
    const { store, orchestrator } = setUp({ results: [result('Heat.1995.1080p.HUGE-GRP', 80)] });
    const title = store.addFilm({ waitForMatch: true });
    expect(await orchestrator.automatic({ titleId: title.id })).toEqual({ outcome: 'waiting' });
    expect(store.attentionRows).toEqual([]);
  });

  it('searches wanted titles, and skips those with a grab on its way', async () => {
    const { store, client, orchestrator } = setUp();
    store.addFilm();
    store.addFilm({ monitored: false });
    expect(await orchestrator.searchWanted()).toBe(1);
    expect(adds(client)).toHaveLength(1);
    expect(await orchestrator.searchWanted()).toBe(0);
  });

  it('grabs from the newest releases for a wanted title', async () => {
    const { store, client, orchestrator } = setUp();
    store.addFilm();
    expect(await orchestrator.syncRecent()).toBe(1);
    expect(adds(client)).toHaveLength(1);
    expect(await orchestrator.syncRecent()).toBe(0);
  });
});
