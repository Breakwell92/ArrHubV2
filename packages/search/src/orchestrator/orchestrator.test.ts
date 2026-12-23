import { randomUUID } from 'node:crypto';
import {
  EpisodeSchema,
  LanguageCodeSchema,
  GrabSchema,
  IndexerIdSchema,
  IndexerSchema,
  PluginError,
  ReleasePickSchema,
  ReleaseSchema,
  ShortlistSchema,
  TitleSchema,
} from '@arrhub/contracts';
import type {
  AttentionItem,
  Grab,
  Indexer,
  LanguageStagePlugin,
  LanguageVerdict,
  IndexerResult,
  MediaTypeModule,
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
import { MemoryAttentionStore } from '../attention/testing.js';
import { LanguageGate } from '../language-gate/gate.js';
import { languagePipelines } from '../language-gate/pipelines.js';
import { defaultProfiles } from '../quality/defaults.js';
import { fileCheckTag, grabTag, SearchOrchestrator } from './orchestrator.js';
import { rulePick } from './pick.js';
import type { CompareInput, PickInput, PickStep } from './pick.js';
import type { FanOut, LanguagePort, OrchestratorStore } from './ports.js';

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
  episodes: OrchestratorStore['episodes'] = { listByTitle: () => [] };
  files = { listByTitle: () => [] };
  qualityProfiles = {
    get: (id: string) => this.profiles.find((p) => p.id === id),
    list: () => this.profiles,
  };
  indexers: OrchestratorStore['indexers'] = { get: () => undefined };
  blocklist = { list: () => [] };
  releases = {
    record: (seen: Omit<Release, 'id' | 'createdAt'>) => {
      const known = this.releaseRows.find((r) => r.downloadUrl === seen.downloadUrl);
      if (known) return known;
      const release = ReleaseSchema.parse({ ...seen, id: randomUUID(), createdAt: stamp() });
      this.releaseRows.push(release);
      return release;
    },
    get: (id: string) => this.releaseRows.find((r) => r.id === id),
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
  attention = new MemoryAttentionStore(stamp);

  get attentionRows(): AttentionItem[] {
    return this.attention.rows;
  }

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
  options: {
    results?: IndexerResult[];
    pick?: PickStep;
    vpn?: boolean;
    failing?: boolean;
    language?: LanguagePort;
    module?: MediaTypeModule;
  } = {},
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
  const module = options.module ?? createFakeMediaTypeModule({ parser });
  const vpnChecks: number[] = [];
  const held: string[] = [];
  const orchestrator = new SearchOrchestrator({
    modules: { get: (id) => (id === module.id ? module : undefined), list: () => [module] },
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
      takeHeld: (releaseId) => void held.push(`take ${releaseId}`),
      dropHeld: (releaseId) => Promise.resolve(void held.push(`drop ${releaseId}`)),
    },
    pick: options.pick ?? rulePick(),
    ...(options.language && { language: options.language }),
    events: { publish: (event) => events.push(event) },
    now,
  });
  cleanups.push(() => orchestrator.close());
  return { store, client, events, orchestrator, vpnChecks, held };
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
          mode: 'metadata_only',
          category: 'arrhub-films',
          tags: [grabTag(grab.id), fileCheckTag],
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

  it('drops a torrent held for the grab at once when the grab fails before taking it', async () => {
    const { store, orchestrator, held } = setUp({ vpn: false });
    const title = store.addFilm();
    const outcome = await orchestrator.automatic({ titleId: title.id });
    expect(outcome).toMatchObject({ outcome: 'grab_failed', message: 'wg0 is down' });
    const ids = store.releaseRows.map(({ id }) => `drop ${id}`);
    expect(held).toEqual([expect.stringMatching(/^drop /)]);
    expect(ids).toContain(held[0]);

    const { store: ok, orchestrator: grabs, held: kept } = setUp();
    const film = ok.addFilm();
    expect(await grabs.automatic({ titleId: film.id })).toMatchObject({ outcome: 'grabbed' });
    expect(kept).toEqual([expect.stringMatching(/^take /)]);
  });
});

describe('a grab of a torrent qBittorrent already has', () => {
  const searched = async () => {
    const world = setUp();
    const title = world.store.addFilm();
    const { id } = world.orchestrator.startInteractive({ titleId: title.id });
    const releaseId = (await settle(world.orchestrator, id))?.entries[0]?.releaseId;
    const magnetUri = world.store.releaseRows.find((r) => r.id === releaseId)?.downloadUrl;
    if (!releaseId || !magnetUri) throw new Error('no entry');
    const leave = (category: string, tags: string[]) =>
      world.client.add({
        source: { kind: 'magnet', magnetUri },
        mode: 'start',
        category,
        tags,
      });
    return { ...world, leave, grab: () => world.orchestrator.grabFromSearch(id, releaseId) };
  };

  it('takes over one left by a title that was removed, so it is imported', async () => {
    const { client, leave, grab } = await searched();
    const { infoHash } = await leave('arrhub-old', ['arrhub-grab-old']);
    client.update(infoHash, { status: 'paused', progress: 1 });

    const { id } = await grab();
    expect(await client.listByTag(grabTag(id))).toEqual([
      expect.objectContaining({ infoHash, category: 'arrhub-films', status: 'seeding' }),
    ]);
  });

  it("only tags another app's torrent, which keeps its category and state", async () => {
    const { client, leave, grab } = await searched();
    const { infoHash } = await leave('tv-sonarr', ['theirs']);
    client.update(infoHash, { status: 'paused', progress: 1 });

    const { id } = await grab();
    expect(await client.listByTag('theirs')).toEqual([
      expect.objectContaining({
        category: 'tv-sonarr',
        status: 'paused',
        tags: ['theirs', grabTag(id)],
      }),
    ]);
  });

  it('grabs again when the last grab has no torrent, and refuses while it has one', async () => {
    const { store, client, grab } = await searched();
    const first = await grab();
    await expect(grab()).rejects.toMatchObject({ kind: 'conflict' });

    if (!first.infoHash) throw new Error('no hash');
    await client.removeTags(first.infoHash, [grabTag(first.id)]);
    const second = await grab();
    expect(await client.listByTag(grabTag(second.id))).toHaveLength(1);
    expect(store.grabRows.map(({ status }) => status)).toEqual(['failed', 'sent']);
  });

  it('keeps the last grab when qBittorrent does not answer', async () => {
    const { store, client, grab } = await searched();
    await grab();
    client.fail('listByTag', new PluginError('unreachable', 'no answer'));
    await expect(grab()).rejects.toMatchObject({ kind: 'unreachable', message: 'no answer' });
    expect(store.grabRows.map(({ status }) => status)).toEqual(['sent']);
  });
});

describe('a game search', () => {
  it('searches the platform chosen, and files a release without one under it', async () => {
    const queried: (string | undefined)[] = [];
    const module = createFakeMediaTypeModule({
      id: 'game',
      parser,
      buildQueries: (item) => {
        queried.push(item.platform);
        const { platform } = item;
        return [
          {
            mediaType: 'game',
            kind: 'text',
            text: item.title.title,
            ...(platform !== undefined && { platform }),
          },
        ];
      },
    });
    const { store, orchestrator } = setUp({ module });
    const game = store.addFilm({ mediaType: 'game', externalIds: { igdb: '1942' } });
    const { id } = orchestrator.startInteractive({ titleId: game.id, platform: 'switch' });
    await settle(orchestrator, id);
    expect(queried).toEqual(['switch']);
    const platforms = (name: string) =>
      store.releaseRows.find((release) => release.releaseName === name)?.parsed.platform;
    expect(platforms('Heat.1995.1080p.BluRay-GRP')).toBe('switch');
    // Not the game, so not said to be for its platform.
    expect(platforms('Cold.1995.1080p.BluRay-GRP')).toBeUndefined();
  });
});

describe('a title its module fills in', () => {
  // As the games module does: the library keeps only the IGDB id, and the name comes from IGDB.
  const filling = (name: () => string) =>
    createFakeMediaTypeModule({
      id: 'game',
      parser,
      prepare: (item) =>
        new Promise((resolve) => {
          resolve({ ...item, title: { ...item.title, title: name() } });
        }),
    });
  const unreachable = () => {
    throw new PluginError('unreachable', 'IGDB could not be reached');
  };

  it('searches and matches with what prepare gives', async () => {
    const { store, client, orchestrator } = setUp({ module: filling(() => 'Heat') });
    const game = store.addFilm({ mediaType: 'game', title: 'IGDB game 1942' });
    expect(await orchestrator.automatic({ titleId: game.id })).toMatchObject({
      outcome: 'grabbed',
    });
    expect(adds(client)).toHaveLength(1);
  });

  it('skips an automatic search, and says why, when prepare cannot', async () => {
    const { store, client, orchestrator } = setUp({ module: filling(unreachable) });
    const game = store.addFilm({ mediaType: 'game', title: 'IGDB game 1942' });
    expect(await orchestrator.automatic({ titleId: game.id })).toEqual({
      outcome: 'skipped',
      message: 'IGDB could not be reached',
    });
    expect(await orchestrator.searchWanted()).toBe(1);
    expect(await orchestrator.syncRecent()).toBe(0);
    expect(adds(client)).toEqual([]);
    expect(store.attentionRows).toEqual([]);
  });

  it('ends an interactive search with the reason when prepare cannot', async () => {
    const { store, orchestrator } = setUp({ module: filling(unreachable) });
    const game = store.addFilm({ mediaType: 'game', title: 'IGDB game 1942' });
    const { id } = orchestrator.startInteractive({ titleId: game.id });
    const done = await settle(orchestrator, id);
    expect(done?.indexers).toEqual([
      expect.objectContaining({ status: 'failed', error: 'IGDB could not be reached' }),
    ]);
    expect(done?.entries).toEqual([]);
  });

  it('matches the newest releases with what prepare gives', async () => {
    const { store, client, orchestrator } = setUp({ module: filling(() => 'Heat') });
    store.addFilm({ mediaType: 'game', title: 'IGDB game 1942' });
    expect(await orchestrator.syncRecent()).toBe(1);
    expect(adds(client)).toHaveLength(1);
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

  it("adds the pick step's comparison of the two nearest offers to the message", async () => {
    const compared: CompareInput[] = [];
    const pick: PickStep = {
      ...rulePick(),
      compare: (input) => {
        compared.push(input);
        return Promise.resolve('The 1080p copy is far over the limit; the 720p one fits');
      },
    };
    const { store, orchestrator } = setUp({
      pick,
      results: [result('Heat.1995.1080p.HUGE-GRP', 80), result('Heat.1995.720p.WEB-DL-GRP', 3)],
    });
    const title = store.addFilm();
    await orchestrator.automatic({ titleId: title.id });
    expect(store.attentionRows[0]?.message).toMatch(
      /The nearest are offered\. The 1080p copy is far over the limit; the 720p one fits$/,
    );
    const [input] = compared;
    expect(input?.offers.map(({ kind }) => kind)).toEqual(['over_size', 'lower_quality']);
    expect(input?.offers[0]?.maxSizeBytes).toBeGreaterThan(0);
    expect(Object.keys(input?.offers[0]?.release ?? {})).not.toContain('downloadUrl');
  });

  it('leaves the comparison out when it fails', async () => {
    const pick: PickStep = {
      ...rulePick(),
      compare: () => Promise.reject(new Error('the model fell over')),
    };
    const { store, orchestrator } = setUp({
      pick,
      results: [result('Heat.1995.1080p.HUGE-GRP', 80), result('Heat.1995.720p.WEB-DL-GRP', 3)],
    });
    const title = store.addFilm();
    expect(await orchestrator.automatic({ titleId: title.id })).toEqual({
      outcome: 'needs_attention',
    });
    expect(store.attentionRows[0]?.message).toMatch(/The nearest are offered$/);
  });

  it('gives the pick step the size limit of each candidate that has one', async () => {
    const seen: PickInput[] = [];
    const pick: PickStep = {
      pick: (input) => {
        seen.push(input);
        return rulePick().pick(input);
      },
    };
    const { store, orchestrator } = setUp({ pick });
    const title = store.addFilm();
    await orchestrator.automatic({ titleId: title.id });
    const limits = seen[0]?.candidates.map(({ maxSizeBytes }) => maxSizeBytes);
    expect(limits).toContainEqual(expect.any(Number));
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

describe('the indexer order', () => {
  const general = IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000c1');
  const nyaa = IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000c2');
  const row = (id: Indexer['id'], name: string, definitionId: string, priority: number) =>
    IndexerSchema.parse({
      id,
      name,
      kind: 'definition',
      definitionId,
      baseUrl: 'https://indexer.invalid',
      hasApiKey: false,
      enabled: true,
      priority,
      minSeeders: 1,
      useFlareSolverr: false,
      createdAt: stamp(),
      updatedAt: stamp(),
    });
  const rows = [row(general, 'General', 'general', 1), row(nyaa, 'Nyaa', 'nyaasi', 25)];
  // As the server passes it for anime: Nyaa first, then the rest by priority.
  const preferNyaa = (indexers: readonly Indexer[]) =>
    indexers.toSorted(
      (a, b) =>
        Number(b.definitionId === 'nyaasi') - Number(a.definitionId === 'nyaasi') ||
        a.priority - b.priority,
    );

  const from = (indexerId: Indexer['id'], name: string, seeders: number): IndexerResult => ({
    ...result(name, 6, seeders),
    indexerId,
    downloadUrl: `https://indexer.invalid/${indexerId}/${name}.torrent`,
  });

  const setUpOrder = (mediaType: 'film' | 'anime') => {
    const store = new MemoryStore();
    store.indexers = { get: (id) => rows.find((r) => r.id === id) };
    const animeCapabilities = {
      ...capabilities,
      categories: [{ id: 5070, name: 'Anime', mediaTypes: ['anime' as const], platforms: [] }],
    };
    // The general indexer has more seeders for the same release, past where seeders score more,
    // and a release that scores higher.
    const providers = [
      new FakeIndexerProvider({
        indexerId: general,
        capabilities: animeCapabilities,
        results: [
          from(general, 'Heat.1995.1080p.WEB-DL-GRP', 300),
          from(general, 'Heat.1995.1080p.BluRay-GRP', 50),
        ],
      }),
      new FakeIndexerProvider({
        indexerId: nyaa,
        capabilities: animeCapabilities,
        results: [from(nyaa, 'Heat.1995.1080p.WEB-DL-GRP.nyaa', 150)],
      }),
    ];
    const searched: string[][] = [];
    const recording: FanOut = (given, query, options) => {
      searched.push(given.map(({ indexerId }) => indexerId));
      return fanOut(given, query, options);
    };
    const named = new FakeReleaseParser({
      'Heat.1995.1080p.WEB-DL-GRP.nyaa': parsedAs('Heat', 'WEBDL-1080p'),
    });
    const parse = (name: string) =>
      name.endsWith('.nyaa') ? named.parse(name) : parser.parse(name);
    const module = createFakeMediaTypeModule({ id: mediaType, parser: { parse } });
    const orchestrator = new SearchOrchestrator({
      modules: { get: (id) => (id === mediaType ? module : undefined), list: () => [module] },
      indexers: { list: () => providers },
      indexerOrder: (type, indexers) => (type === 'anime' ? preferNyaa(indexers) : undefined),
      fanOut: recording,
      store,
      downloads: {
        client: () => new FakeDownloadClient(),
        beforeGrab: () => Promise.resolve({ ok: true }),
        category: () => undefined,
      },
      pick: rulePick(),
      events: { publish: () => undefined },
      now,
    });
    cleanups.push(() => orchestrator.close());
    const title = store.addFilm({ mediaType, runtimeMinutes: 170 });
    // An anime's size limits are per episode, so it needs one.
    const episode = EpisodeSchema.parse({
      id: randomUUID(),
      titleId: title.id,
      seasonNumber: 1,
      episodeNumber: 1,
      monitored: true,
      createdAt: stamp(),
      updatedAt: stamp(),
    });
    if (mediaType === 'anime') store.episodes = { listByTitle: () => [episode] };
    const name = (id: string) => {
      const release = store.releaseRows.find((r) => r.id === id);
      return `${release?.indexerId === nyaa ? 'nyaa' : 'general'} ${release?.parsed.quality ?? ''}`;
    };
    return { orchestrator, title, searched, name };
  };

  it('searches the preferred indexers first and gives them ties, without leaving others out', async () => {
    const { orchestrator, title, searched, name } = setUpOrder('anime');
    const { id } = orchestrator.startInteractive({ titleId: title.id });
    const search = await settle(orchestrator, id);
    expect(searched).toEqual([[nyaa, general]]);
    expect(search?.indexers.map((i) => i.name)).toEqual(['Nyaa', 'General']);
    const entries = search?.entries.map((e) => [name(e.releaseId), e.score]) ?? [];
    // The higher score still wins. The tie goes to Nyaa, despite fewer seeders.
    expect(entries.map(([n]) => n)).toEqual([
      'general Bluray-1080p',
      'nyaa WEBDL-1080p',
      'general WEBDL-1080p',
    ]);
    expect(entries[1]?.[1]).toBe(entries[2]?.[1]);
  });

  it('leaves other media types in the registry order, with ties by seeders', async () => {
    const { orchestrator, title, searched, name } = setUpOrder('film');
    const { id } = orchestrator.startInteractive({ titleId: title.id });
    const search = await settle(orchestrator, id);
    expect(searched).toEqual([[general, nyaa]]);
    expect(search?.entries.map((e) => name(e.releaseId))).toEqual([
      'general Bluray-1080p',
      'general WEBDL-1080p',
      'nyaa WEBDL-1080p',
    ]);
  });
});

describe('the language hooks', () => {
  /** A gate whose one stage reads the audio from the release name. */
  const gateSaying = (says: Record<string, [string, number]>): LanguagePort => {
    const verdicts = new Map<string, LanguageVerdict>();
    const stage: LanguageStagePlugin = {
      id: 'release_name',
      costTier: 0,
      evaluate: (release) => {
        const said = says[release.releaseName];
        if (!said) return Promise.resolve(undefined);
        const [audio, confidence] = said;
        const languages = [LanguageCodeSchema.parse(audio)];
        return Promise.resolve({
          signal: {
            stage: 'release_name',
            audioLanguages: languages,
            subtitleLanguages: [],
            confidence,
            reasons: ['the name'],
            checkedAt: stamp(),
          },
        });
      },
    };
    const store = {
      getVerdict: (id: string) => verdicts.get(id),
      saveVerdict: (id: string, verdict: LanguageVerdict) => Boolean(verdicts.set(id, verdict)),
    };
    return new LanguageGate({
      ...languagePipelines({ stages: [stage], store, now }),
      checkVpn: () => Promise.resolve({ ok: true }),
    });
  };

  it('rejects the wrong language in an interactive search, with the reason', async () => {
    const language = gateSaying({
      'Heat.1995.1080p.BluRay-GRP': ['ja', 0.9],
      'Heat.1995.1080p.WEB-DL-GRP': ['en', 0.9],
    });
    const { store, orchestrator } = setUp({ language });
    const title = store.addFilm({ languagePreference: 'english_required' });
    const { id } = orchestrator.startInteractive({ titleId: title.id });
    const search = await settle(orchestrator, id);
    const name = (releaseId: string) =>
      store.releaseRows.find((r) => r.id === releaseId)?.releaseName;
    expect(search?.entries.map((e) => name(e.releaseId))).toEqual(['Heat.1995.1080p.WEB-DL-GRP']);
    expect(search?.rejected).toContainEqual(
      expect.objectContaining({
        code: 'language',
        reason: 'Japanese audio and no subtitles known (90% sure): not English required',
      }),
    );
    expect(search?.releases.find((r) => r.id === search.entries[0]?.releaseId)).toMatchObject({
      languageMatch: 'match',
    });
  });

  it('grabs a sure pick and records its verdict', async () => {
    const language = gateSaying({ 'Heat.1995.1080p.BluRay-GRP': ['en', 0.9] });
    const { store, client, orchestrator } = setUp({ language });
    const title = store.addFilm({ languagePreference: 'english_required' });
    const result = await orchestrator.automatic({ titleId: title.id });
    expect(result.outcome).toBe('grabbed');
    expect(adds(client)).toHaveLength(1);
    expect(store.pickRows[0]?.verdict?.audioLanguages).toEqual(['en']);
  });

  it('holds an unsure pick for Needs attention', async () => {
    const language = gateSaying({ 'Heat.1995.1080p.BluRay-GRP': ['en', 0.5] });
    const { store, client, orchestrator } = setUp({ language });
    const title = store.addFilm({ languagePreference: 'english_required' });
    const result = await orchestrator.automatic({ titleId: title.id });
    expect(result.outcome).toBe('needs_attention');
    expect(adds(client)).toEqual([]);
    const picked = store.releaseRows.find((r) => r.releaseName === 'Heat.1995.1080p.BluRay-GRP');
    expect(store.attentionRows).toEqual([
      expect.objectContaining({
        kind: 'low_confidence',
        confidence: 0.5,
        releaseId: picked?.id,
        verdict: expect.objectContaining({ confidence: 0.5 }) as LanguageVerdict,
      }),
    ]);
  });

  it('refreshes the release and verdict of an open item, not only its message', async () => {
    let gate = gateSaying({ 'Heat.1995.1080p.BluRay-GRP': ['en', 0.5] });
    const language: LanguagePort = { forSearch: (item, scope) => gate.forSearch(item, scope) };
    const { store, events, orchestrator } = setUp({ language });
    const title = store.addFilm({ languagePreference: 'english_required' });
    await orchestrator.automatic({ titleId: title.id });
    const [first] = store.attentionRows;
    gate = gateSaying({ 'Heat.1995.1080p.BluRay-GRP': ['en', 0.4] });
    await orchestrator.automatic({ titleId: title.id });
    expect(store.attentionRows).toHaveLength(1);
    expect(store.attentionRows[0]).toMatchObject({
      id: first?.id,
      confidence: 0.4,
      verdict: expect.objectContaining({ confidence: 0.4 }) as LanguageVerdict,
    });
    // Sent again with the same id, so clients replace it.
    const added = events.filter((event) => event.type === 'attention_added');
    expect(added).toHaveLength(2);
    expect(added[1]).toMatchObject({ item: { id: first?.id, titleName: 'Heat' }, openCount: 1 });
  });
});

describe('Needs attention', () => {
  const askFirst = () => rulePick({ autoPickClosest: () => false });

  it('grabs an offered release as the user, with the VPN check', async () => {
    const { store, client, orchestrator, vpnChecks } = setUp({ pick: askFirst() });
    const title = store.addFilm();
    await orchestrator.automatic({ titleId: title.id });
    const [item] = store.attentionRows;
    const releaseId = item?.offers[1]?.releaseId;
    if (!item || !releaseId) throw new Error('no item');
    const grab = await orchestrator.grabRelease(title.id, releaseId, {
      reason: 'Chosen in Needs attention',
      ...(item.shortlistId && { shortlistId: item.shortlistId }),
    });
    expect(grab).toMatchObject({ titleId: title.id, releaseId, status: 'sent' });
    expect(adds(client)).toHaveLength(1);
    expect(vpnChecks).toHaveLength(1);
    expect(store.pickRows.at(-1)).toMatchObject({
      pickedBy: 'user',
      reason: 'Chosen in Needs attention',
      shortlistId: item.shortlistId,
    });
  });

  it('sends nothing when the VPN check fails', async () => {
    const { store, client, orchestrator } = setUp({ pick: askFirst(), vpn: false });
    const title = store.addFilm();
    await orchestrator.automatic({ titleId: title.id });
    const releaseId = store.attentionRows[0]?.offers[0]?.releaseId;
    if (!releaseId) throw new Error('no offer');
    await expect(
      orchestrator.grabRelease(title.id, releaseId, { reason: 'Chosen' }),
    ).rejects.toMatchObject({ kind: 'vpn', message: 'wg0 is down' });
    expect(adds(client)).toEqual([]);
  });

  it('refuses a release of another title, or none', async () => {
    const { store, orchestrator } = setUp({ pick: askFirst() });
    const heat = store.addFilm();
    const other = store.addFilm({ title: 'Cold' });
    await orchestrator.automatic({ titleId: heat.id });
    const releaseId = store.attentionRows[0]?.offers[0]?.releaseId;
    if (!releaseId) throw new Error('no offer');
    await expect(
      orchestrator.grabRelease(other.id, releaseId, { reason: 'Chosen' }),
    ).rejects.toMatchObject({ kind: 'conflict' });
    await expect(
      orchestrator.grabRelease(heat.id, randomUUID() as typeof releaseId, { reason: 'Chosen' }),
    ).rejects.toMatchObject({ kind: 'not_found' });
  });

  it('shows the releases of an item without their links', async () => {
    const { store, orchestrator } = setUp({ pick: askFirst() });
    const title = store.addFilm();
    await orchestrator.automatic({ titleId: title.id });
    const ids = store.attentionRows[0]?.offers.map(({ releaseId }) => releaseId) ?? [];
    const shown = orchestrator.releasesOf(title.id, ids);
    expect(shown.map(({ id }) => id)).toEqual(ids);
    expect(JSON.stringify(shown)).not.toContain('magnet:');
    expect(shown.some((r) => r.maxSizeBytes !== undefined)).toBe(true);
    const [item] = store.attentionRows;
    if (!item) throw new Error('no item');
    expect(orchestrator.attention.entry(item).releases).toHaveLength(2);
  });

  it('searches a title again in the background', async () => {
    const { store, client, orchestrator } = setUp();
    const title = store.addFilm();
    orchestrator.startTitle(title.id);
    await vi.waitFor(() => {
      expect(adds(client)).toHaveLength(1);
    });
    expect(() => {
      orchestrator.startTitle(randomUUID() as typeof title.id);
    }).toThrow('No such title');
  });
});
