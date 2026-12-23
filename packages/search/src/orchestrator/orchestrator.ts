// Search and grab: ties the indexers, the media modules, the filters, the pick step and the
// download client together. Nothing here knows one media type from another.
import { randomUUID } from 'node:crypto';
import { PluginError, ReleasePickIdSchema, ShortlistIdSchema } from '@arrhub/contracts';
import { fileListTag } from '@arrhub/language';
import type {
  Grab,
  GrabId,
  GrabSummary,
  DownloadClient,
  IndexerId,
  InfoHash,
  IndexerProvider,
  IndexerResult,
  IndexerSearch,
  LibraryItem,
  MediaType,
  MediaTypeModule,
  ParsedRelease,
  Release,
  ReleaseId,
  ReleaseMatch,
  ReleasePick,
  Search,
  SearchRelease,
  SearchScope,
  SearchTarget,
  ShortlistId,
  Title,
  TitleId,
} from '@arrhub/contracts';
import { AttentionList, choiceKinds, releaseIdsOf } from '../attention/list.js';
import type { EntryDetails, NewAttention } from '../attention/list.js';
import { defaultMinSeeders } from '../filters/filters.js';
import { defaultProfileName, defaultProfiles } from '../quality/defaults.js';
import { evaluate, runtimeOf, toSearchRelease } from './evaluate.js';
import type { EvaluateContext, Evaluation, Found } from './evaluate.js';
import { toPickRelease } from './pick.js';
import type { OfferCandidate, PickCandidate } from './pick.js';
import { OrchestratorError } from './ports.js';
import type { LanguageCheck, OrchestratorDeps } from './ports.js';
import { wantedTargets } from './wanted.js';

/** The tag on every torrent ArrHub sends, which names its grab. */
export const grabTag = (grabId: GrabId): string => `arrhub-grab-${grabId}`;

/**
 * On a grab's torrent that is stopped, or stops once its file list arrives, until the importer has
 * checked its file types and starts it.
 */
export const fileCheckTag = 'arrhub-check-files';

/** How long an interactive search is kept for its grab, and how many at most. */
export const searchLifetimeMs = 6 * 60 * 60_000;
export const maxSearches = 100;

// A grab with nothing in the download queue after this long is taken as lost.
const lostGrabMs = 24 * 60 * 60_000;

export type AutomaticOutcome =
  | { outcome: 'grabbed'; grab: GrabSummary }
  | { outcome: 'needs_attention' | 'waiting' | 'nothing_found' }
  | { outcome: 'grab_failed'; message: string }
  /** Not searched, as the media type's module couldn't fill in what it needs, such as a game's name. */
  | { outcome: 'skipped'; message: string };

interface Loaded {
  item: LibraryItem;
  module: MediaTypeModule;
  scope: SearchScope;
}

interface Run {
  found: Found[];
  indexers: IndexerSearch[];
  evaluation: Evaluation;
  language?: LanguageCheck | undefined;
}

interface Session {
  search: Search;
  loaded: Loaded;
  releases: Map<ReleaseId, Release>;
  shortlistId?: ShortlistId;
  startedAt: number;
}

/** A grab without its links, which can hold an indexer key. */
const summaryOf = (grab: Grab): GrabSummary => {
  const summary: Partial<Grab> = { ...grab };
  delete summary.torrentUrl;
  delete summary.magnetUri;
  return summary as GrabSummary;
};

const messageOf = (error: unknown): string =>
  error instanceof PluginError || error instanceof OrchestratorError
    ? error.message
    : 'The download client did not answer properly';

export class SearchOrchestrator {
  readonly #deps: OrchestratorDeps;
  readonly #searches = new Map<string, Session>();
  readonly #running = new Set<Promise<void>>();
  readonly #closing = new AbortController();
  readonly #attentionList: AttentionList;

  constructor(deps: OrchestratorDeps) {
    this.#deps = deps;
    this.#attentionList = new AttentionList({
      store: deps.store.attention,
      events: deps.events,
      titleName: (titleId) => deps.store.titles.get(titleId)?.title,
      releases: (item) => (item.titleId ? this.releasesOf(item.titleId, releaseIdsOf(item)) : []),
    });
  }

  /** Needs attention, as the orchestrator adds to it. */
  get attention(): AttentionList {
    return this.#attentionList;
  }

  get #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  /**
   * Starts an interactive search and answers at once. A `search_progress` event follows each
   * time there is more to get. Throws `not_found` for an unknown title, season or episode.
   */
  startInteractive(target: SearchTarget): Search {
    const loaded = this.#load(target);
    const { providers } = this.#providersFor(loaded.item.title.mediaType);
    const search: Search = {
      id: ShortlistIdSchema.parse(randomUUID()),
      titleId: target.titleId,
      ...(target.seasonId && { seasonId: target.seasonId }),
      ...(target.episodeId && { episodeId: target.episodeId }),
      entries: [],
      rejected: [],
      createdAt: this.#now.toISOString(),
      status: 'running',
      indexers: providers.map(({ indexerId }) => this.#indexerSearch(indexerId)),
      releases: [],
    };
    const session: Session = { search, loaded, releases: new Map(), startedAt: Date.now() };
    this.#keep(session);
    this.#background(this.#runInteractive(session));
    return search;
  }

  /** What an interactive search has found so far. */
  getSearch(id: string): Search | undefined {
    return this.#searches.get(id)?.search;
  }

  /**
   * Grabs a release from an interactive search, and records the choice as feedback. Throws
   * `not_found` when the search or release is unknown.
   */
  async grabFromSearch(
    searchId: string,
    releaseId: ReleaseId,
    options: { signal?: AbortSignal } = {},
  ): Promise<GrabSummary> {
    const session =
      this.#searches.get(searchId) ??
      fail('not_found', 'No such search. It may have expired, so search again');
    const release =
      session.releases.get(releaseId) ?? fail('not_found', 'That release is not in this search');
    const { search } = session;
    const reason = this.#choiceReason(search, releaseId);
    return this.#grab(session.loaded, release, options.signal, () =>
      this.#deps.store.picks.create({
        titleId: search.titleId,
        releaseId,
        ...(session.shortlistId && { shortlistId: session.shortlistId }),
        reason,
        pickedBy: 'user',
      }),
    );
  }

  /**
   * Grabs a release for a title as the user's own choice, as from Needs attention. The VPN check
   * applies; the language gate doesn't, since the user has seen the verdict. Throws `not_found`
   * for an unknown title or release, and `conflict` for a release of another title.
   */
  async grabRelease(
    titleId: TitleId,
    releaseId: ReleaseId,
    options: { reason: string; shortlistId?: ShortlistId; signal?: AbortSignal | undefined },
  ): Promise<GrabSummary> {
    const loaded = this.#load({ titleId });
    const release =
      this.#deps.store.releases.get(releaseId) ?? fail('not_found', 'No such release');
    if (release.titleId !== undefined && release.titleId !== titleId) {
      fail('conflict', 'That release is for another title');
    }
    return this.#grab(loaded, release, options.signal, () =>
      this.#deps.store.picks.create({
        titleId,
        releaseId,
        ...(options.shortlistId && { shortlistId: options.shortlistId }),
        reason: options.reason,
        pickedBy: 'user',
      }),
    );
  }

  /**
   * Searches again, in the background, for everything a title still needs, or the whole title
   * when it needs nothing by the usual measure. Throws `not_found` for an unknown title.
   */
  startTitle(titleId: TitleId): void {
    const { item } = this.#load({ titleId });
    const today = this.#now.toISOString().slice(0, 10);
    const wanted = wantedTargets(item, this.#deps.store.files.listByTitle(titleId), today);
    const targets = wanted.length > 0 ? wanted : [{ titleId }];
    const signal = this.#closing.signal;
    this.#background(
      (async () => {
        for (const target of targets) {
          signal.throwIfAborted();
          const result = await this.automatic(target, { signal });
          this.#deps.log?.info({ ...target, ...result }, 'search again');
        }
      })(),
    );
  }

  /**
   * Releases as Needs attention shows them, with the most the title's profile allows. Unknown ids
   * and releases of other titles are left out.
   */
  releasesOf(titleId: TitleId, releaseIds: readonly ReleaseId[]): SearchRelease[] {
    const { store } = this.#deps;
    const title = store.titles.get(titleId);
    if (!title) return [];
    const item = this.#itemOf(title);
    const profile = this.#profileOf(title);
    return releaseIds.flatMap((id) => {
      const release = store.releases.get(id);
      if (!release || (release.titleId !== undefined && release.titleId !== titleId)) return [];
      const scope = this.#scopeOfRelease(item, release);
      return [
        toSearchRelease(release, {
          profile,
          runtime: runtimeOf(item, scope),
          languagePreference: title.languagePreference,
        }),
      ];
    });
  }

  /** Checks the target, then searches, picks and grabs in the background. */
  startAutomatic(target: SearchTarget): void {
    this.#load(target);
    this.#background(
      this.automatic(target, { signal: this.#closing.signal }).then(() => undefined),
    );
  }

  /**
   * Searches for a target, then grabs what the pick step chooses, or adds it to Needs attention.
   * When nothing passes the filters, the nearest offers go to Needs attention, unless the title
   * waits for a match.
   */
  async automatic(
    target: SearchTarget,
    options: { signal?: AbortSignal } = {},
  ): Promise<AutomaticOutcome> {
    let loaded = this.#load(target);
    try {
      loaded = await this.#prepared(loaded, options.signal);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!(error instanceof PluginError)) throw error;
      this.#deps.log?.warn(
        { ...target, message: error.message },
        'a search was skipped, as what it needs to search with is not known',
      );
      return { outcome: 'skipped', message: error.message };
    }
    const run = await this.#search(loaded, { stopWhenFound: true, ...options });
    return this.#decide(loaded, run.found, run.evaluation, {
      raise: true,
      language: run.language,
      ...options,
    });
  }

  /** Searches for what every monitored title still needs. Returns how many searches ran. */
  async searchWanted(options: { signal?: AbortSignal; limit?: number } = {}): Promise<number> {
    const { store, modules, log } = this.#deps;
    const { limit = 50, signal } = options;
    const today = this.#now.toISOString().slice(0, 10);
    let count = 0;
    for (const title of store.titles.list({ monitored: true })) {
      if (!modules.get(title.mediaType) || this.#busy(title)) continue;
      const item = this.#itemOf(title);
      for (const target of wantedTargets(item, store.files.listByTitle(title.id), today)) {
        if (count >= limit) return count;
        signal?.throwIfAborted();
        count += 1;
        try {
          const result = await this.automatic(target, { ...(signal && { signal }) });
          log?.info({ ...target, ...result }, 'automatic search');
        } catch (error) {
          signal?.throwIfAborted();
          log?.warn({ ...target, err: error }, 'an automatic search failed');
        }
      }
    }
    return count;
  }

  /**
   * Reads each indexer's newest releases, as Radarr and Sonarr read RSS, and grabs any that a
   * wanted title needs. Nothing goes to Needs attention unless the pick step asks. Returns how
   * many it grabbed.
   */
  async syncRecent(options: { signal?: AbortSignal } = {}): Promise<number> {
    const { store, modules, fanOut } = this.#deps;
    const today = this.#now.toISOString().slice(0, 10);
    let grabbed = 0;
    for (const module of modules.list()) {
      const { providers } = this.#providersFor(module.id);
      if (providers.length === 0) continue;
      const wanted = store.titles
        .list({ mediaType: module.id, monitored: true })
        .filter((title) => !this.#busy(title))
        .map((title) => {
          const item = this.#itemOf(title);
          return { item, targets: wantedTargets(item, store.files.listByTitle(title.id), today) };
        })
        .filter(({ targets }) => targets.length > 0);
      if (wanted.length === 0) continue;
      // Each title as its module fills it in. One it can't is left out of this sync.
      const ready: typeof wanted = [];
      for (const entry of wanted) {
        try {
          const loaded = { item: entry.item, module, scope: { kind: 'title' } as const };
          ready.push({ ...entry, item: (await this.#prepared(loaded, options.signal)).item });
        } catch (error) {
          options.signal?.throwIfAborted();
          if (!(error instanceof PluginError)) throw error;
          this.#deps.log?.warn(
            { titleId: entry.item.title.id, message: error.message },
            'a title was left out of the sync, as what it needs to match with is not known',
          );
        }
      }
      if (ready.length === 0) continue;
      const query = { mediaType: module.id, kind: 'text', text: '' } as const;
      const { results } = await fanOut(providers, query, { ...options });
      const parsed = results.map((result) => ({
        result,
        parsed: module.parser.parse(result.releaseName),
      }));
      for (const { item, targets } of ready) {
        const found = parsed.flatMap(({ result, parsed: name }) => {
          const match = module.matchRelease(name, item);
          return match.matches ? [{ release: this.#record(result, name, item, match), match }] : [];
        });
        if (found.length === 0) continue;
        for (const target of targets) {
          const loaded = { item, module, scope: this.#scopeOf(target, item) };
          const language = this.#deps.language?.forSearch(item, loaded.scope);
          const context = this.#context(loaded);
          const evaluation = language
            ? await language.evaluate(found, context, options)
            : evaluate(found, context);
          if (evaluation.entries.length === 0) continue;
          const result = await this.#decide(loaded, found, evaluation, {
            raise: false,
            language,
            ...options,
          });
          if (result.outcome === 'grabbed') grabbed += 1;
          // One decision for each title in each sync: a grab may cover the other targets.
          break;
        }
      }
    }
    return grabbed;
  }

  /** Stops what runs in the background, and waits for it. */
  async close(): Promise<void> {
    this.#closing.abort(new Error('the server is stopping'));
    await Promise.allSettled([...this.#running]);
  }

  #background(work: Promise<void>): void {
    const running = work
      .catch((error: unknown) => {
        if (!this.#closing.signal.aborted) {
          this.#deps.log?.warn({ err: error }, 'a background search failed');
        }
      })
      .finally(() => {
        this.#running.delete(running);
      });
    this.#running.add(running);
  }

  #keep(session: Session): void {
    const now = Date.now();
    for (const [id, { startedAt }] of this.#searches) {
      if (now - startedAt > searchLifetimeMs) this.#searches.delete(id);
    }
    while (this.#searches.size >= maxSearches) {
      const [oldest] = this.#searches.keys();
      if (oldest === undefined) break;
      this.#searches.delete(oldest);
    }
    this.#searches.set(session.search.id, session);
  }

  async #runInteractive(session: Session): Promise<void> {
    const { events, store } = this.#deps;
    const publish = () => {
      events.publish({ type: 'search_progress', searchId: session.search.id });
    };
    const show = (run: Pick<Run, 'indexers' | 'evaluation' | 'found'>) => {
      for (const { release } of run.found) session.releases.set(release.id, release);
      session.search = {
        ...session.search,
        indexers: run.indexers,
        entries: run.evaluation.entries,
        rejected: run.evaluation.rejected,
        releases: run.evaluation.releases,
      };
    };
    try {
      session.loaded = await this.#prepared(session.loaded, this.#closing.signal);
      const run = await this.#search(session.loaded, {
        signal: this.#closing.signal,
        onProgress: (progress) => {
          show(progress);
          publish();
        },
      });
      show(run);
      const { titleId, entries, rejected } = session.search;
      session.shortlistId = store.shortlists.create({ titleId, entries, rejected }).id;
      const pick = await this.#rulePickOf(session, run);
      session.search = { ...session.search, status: 'done', ...(pick && { pick }) };
    } catch (error) {
      const indexers = session.search.indexers.map((indexer) =>
        indexer.status === 'searching'
          ? {
              ...indexer,
              status: 'failed' as const,
              error: error instanceof PluginError ? error.message : 'The search stopped',
            }
          : indexer,
      );
      session.search = { ...session.search, status: 'done', indexers };
      throw error;
    } finally {
      publish();
    }
  }

  /** What V2 itself would grab from an interactive search, without grabbing it. */
  async #rulePickOf(session: Session, run: Run): Promise<ReleasePick | undefined> {
    const candidates = this.#candidates(run.found, run.evaluation);
    if (candidates.length === 0) return undefined;
    const decision = await this.#deps.pick.pick(
      { mediaType: session.loaded.item.title.mediaType, candidates },
      { signal: this.#closing.signal },
    );
    if (decision.action !== 'grab') return undefined;
    return {
      id: ReleasePickIdSchema.parse(randomUUID()),
      titleId: session.search.titleId,
      releaseId: decision.releaseId,
      ...(session.shortlistId && { shortlistId: session.shortlistId }),
      reason: decision.reason,
      pickedBy: decision.pickedBy,
      ...(decision.confidence !== undefined && { confidence: decision.confidence }),
      createdAt: this.#now.toISOString(),
    };
  }

  #choiceReason(search: Search, releaseId: ReleaseId): string {
    const rank = search.entries.findIndex((entry) => entry.releaseId === releaseId);
    const rejected = search.rejected.find((entry) => entry.releaseId === releaseId);
    const ours = search.pick?.releaseId === releaseId ? ", the same as V2's own pick" : '';
    if (rank >= 0) {
      const of = String(search.entries.length);
      return `Chosen in an interactive search: number ${String(rank + 1)} of ${of}${ours}`;
    }
    if (rejected)
      return `Chosen in an interactive search although it was rejected: ${rejected.reason}`;
    return 'Chosen in an interactive search';
  }

  #candidates(found: readonly Found[], evaluation: Evaluation): PickCandidate[] {
    const releases = new Map(found.map(({ release }) => [release.id, release]));
    const limits = new Map(evaluation.releases.map(({ id, maxSizeBytes }) => [id, maxSizeBytes]));
    return evaluation.entries.flatMap((entry) => {
      const release = releases.get(entry.releaseId);
      if (!release) return [];
      const parts = evaluation.scores.get(entry.releaseId)?.parts;
      const maxSizeBytes = limits.get(entry.releaseId);
      return [
        {
          release: toPickRelease(release),
          entry,
          ...(parts && { parts }),
          ...(maxSizeBytes !== undefined && { maxSizeBytes }),
        },
      ];
    });
  }

  /**
   * The pick step's one line on the two nearest offers, when it has one. A failure only leaves it
   * out, as the offers go to Needs attention either way.
   */
  async #compare(
    mediaType: MediaType,
    found: readonly Found[],
    evaluation: Evaluation,
    signal: AbortSignal | undefined,
  ): Promise<string | undefined> {
    const { pick } = this.#deps;
    if (!pick.compare || evaluation.offers.length < 2) return undefined;
    const releases = new Map(found.map(({ release }) => [release.id, release]));
    const limits = new Map(evaluation.releases.map(({ id, maxSizeBytes }) => [id, maxSizeBytes]));
    const offers = evaluation.offers.flatMap((offer): OfferCandidate[] => {
      const release = releases.get(offer.entry.releaseId);
      if (!release) return [];
      const maxSizeBytes =
        offer.kind === 'over_size' ? offer.maxBytes : limits.get(offer.entry.releaseId);
      return [
        {
          release: toPickRelease(release),
          entry: offer.entry,
          kind: offer.kind,
          ...(maxSizeBytes !== undefined && { maxSizeBytes: Math.round(maxSizeBytes) }),
        },
      ];
    });
    try {
      return await pick.compare({ mediaType, offers }, signal ? { signal } : {});
    } catch (error) {
      signal?.throwIfAborted();
      this.#deps.log?.warn({ err: error }, 'the offer comparison failed');
      return undefined;
    }
  }

  async #decide(
    loaded: Loaded,
    found: readonly Found[],
    evaluation: Evaluation,
    options: { raise: boolean; signal?: AbortSignal; language?: LanguageCheck | undefined },
  ): Promise<AutomaticOutcome> {
    const { store } = this.#deps;
    const pick = options.language ? options.language.guard(this.#deps.pick) : this.#deps.pick;
    const { title } = loaded.item;
    if (found.length === 0) return { outcome: 'nothing_found' };
    const { entries, rejected } = evaluation;
    if (entries.length === 0 && (!options.raise || title.waitForMatch))
      return { outcome: 'waiting' };
    const shortlist = store.shortlists.create({ titleId: title.id, entries, rejected });

    if (entries.length === 0) {
      const offers = evaluation.offers.map(({ entry }) => entry);
      const near = offers.length > 0 ? 'The nearest are offered' : 'Nothing comes close';
      const comparison = await this.#compare(title.mediaType, found, evaluation, options.signal);
      const message = `None of the ${String(found.length)} releases found meets the requirements. ${near}`;
      this.#attention(title, evaluation, {
        titleId: title.id,
        kind: 'nothing_meets_requirements',
        shortlistId: shortlist.id,
        message: comparison ? `${message}. ${comparison}` : message,
        offers,
      });
      return { outcome: 'needs_attention' };
    }

    const candidates = this.#candidates(found, evaluation);
    const decision = await pick.pick(
      { mediaType: title.mediaType, candidates },
      { ...(options.signal && { signal: options.signal }) },
    );
    if (decision.action === 'ask') {
      this.#attention(title, evaluation, {
        titleId: title.id,
        kind: decision.kind,
        shortlistId: shortlist.id,
        message: decision.reason,
        ...(decision.confidence !== undefined && { confidence: decision.confidence }),
        ...(decision.releaseId && { releaseId: decision.releaseId }),
        ...(decision.verdict && { verdict: decision.verdict }),
        offers: entries,
      });
      return { outcome: 'needs_attention' };
    }

    const release = found.find((f) => f.release.id === decision.releaseId)?.release;
    if (!release) {
      await this.#deps.downloads.dropHeld?.(decision.releaseId).catch(() => undefined);
      return { outcome: 'grab_failed', message: 'The pick is not in the shortlist' };
    }
    try {
      const grab = await this.#grab(loaded, release, options.signal, () =>
        store.picks.create({
          titleId: title.id,
          releaseId: release.id,
          shortlistId: shortlist.id,
          reason: decision.reason,
          pickedBy: decision.pickedBy,
          ...(decision.confidence !== undefined && { confidence: decision.confidence }),
          ...(decision.verdict && { verdict: decision.verdict }),
        }),
      );
      return { outcome: 'grabbed', grab };
    } catch (error) {
      options.signal?.throwIfAborted();
      const message = messageOf(error);
      this.#deps.log?.warn({ titleId: title.id, releaseId: release.id, message }, 'a grab failed');
      return { outcome: 'grab_failed', message };
    }
  }

  /** Adds an item to Needs attention, or refreshes the open one that asks the same question. */
  #attention(
    title: Title,
    evaluation: Evaluation,
    input: NewAttention & { titleId: TitleId },
  ): void {
    const ids = new Set([
      ...input.offers.map(({ releaseId }) => releaseId),
      ...(input.releaseId ? [input.releaseId] : []),
    ]);
    const details: EntryDetails = {
      titleName: title.title,
      releases: evaluation.releases.filter(({ id }) => ids.has(id)),
    };
    this.#attentionList.raise(input, details);
  }

  /**
   * Checks the VPN, sends the torrent with the media type's category and a tag naming the grab, to
   * wait for the check of its file types, records the grab and announces it. `makePick` records the choice once the checks pass.
   */
  async #grab(
    { item }: Loaded,
    release: Release,
    signal: AbortSignal | undefined,
    makePick: () => ReleasePick,
  ): Promise<GrabSummary> {
    const { store, downloads, indexers, events } = this.#deps;
    const { title } = item;
    const options = signal ? { signal } : {};
    let client: DownloadClient;
    let provider: IndexerProvider;
    try {
      client = downloads.client() ?? fail('conflict', 'No download client is set up');
      provider =
        indexers.list().find(({ indexerId }) => indexerId === release.indexerId) ??
        fail('conflict', 'The indexer that found this release is no longer set up');
      const check = await downloads.beforeGrab(options);
      if (!check.ok) fail('vpn', check.message ?? 'The VPN check failed');
      await this.#clearLostGrabs(title.id, release.id, client, options);
    } catch (error) {
      // A torrent the language check held for this grab would otherwise wait out its hold.
      await downloads.dropHeld?.(release.id).catch(() => undefined);
      throw error;
    }

    const held = downloads.takeHeld?.(release.id);
    const pick = makePick();
    const link = release.downloadUrl.startsWith('magnet:')
      ? { magnetUri: release.downloadUrl }
      : { torrentUrl: release.downloadUrl };
    let grab = store.grabs.create({
      titleId: title.id,
      releaseId: release.id,
      releasePickId: pick.id,
      ...link,
      status: 'pending',
    });
    try {
      const category = downloads.category(title.mediaType);
      const tags = [grabTag(grab.id)];
      let infoHash: InfoHash;
      if (held) {
        ({ infoHash } = held);
        const waiting = [...tags, fileCheckTag];
        await adopt(client, infoHash, { tags: waiting, ...(category && { category }) }, options);
      } else {
        const source = await provider.fetchTorrent(release.downloadUrl, options);
        const added = await client.add(
          {
            source,
            mode: 'metadata_only',
            ...(category && { category }),
            tags: [...tags, fileCheckTag],
          },
          options,
        );
        ({ infoHash } = added);
        // The client leaves a torrent it already had as it was, without this grab's tag, and the
        // download monitor only sees tagged ones.
        if (added.alreadyPresent) {
          await adoptPresent(client, infoHash, { tags, ...(category && { category }) }, options);
        }
      }
      grab = store.grabs.update(grab.id, { status: 'sent', infoHash }) ?? grab;
    } catch (error) {
      if (held) await client.remove(held.infoHash, { deleteData: true }).catch(() => undefined);
      grab = store.grabs.update(grab.id, { status: 'failed', error: messageOf(error) }) ?? grab;
      events.publish({ type: 'grab', grab: summaryOf(grab) });
      throw new OrchestratorError('unreachable', messageOf(error));
    }
    const summary = summaryOf(grab);
    events.publish({ type: 'grab', grab: summary });
    return summary;
  }

  /**
   * Refuses a release whose grab is still on its way. A sent grab with no torrent in the client is
   * lost: its torrent was removed there, or never got the grab's tag. It is failed, so the release
   * can be grabbed again.
   */
  async #clearLostGrabs(
    titleId: TitleId,
    releaseId: ReleaseId,
    client: DownloadClient,
    options: { signal?: AbortSignal },
  ): Promise<void> {
    const { store } = this.#deps;
    const active = () =>
      store.grabs
        .list({ titleId })
        .filter((g) => g.releaseId === releaseId)
        .filter(({ status }) => status === 'pending' || status === 'sent');
    const lost: GrabId[] = [];
    for (const { id, status } of active()) {
      if (status !== 'sent') continue;
      try {
        if ((await client.listByTag(grabTag(id), options)).length === 0) lost.push(id);
      } catch (error) {
        if (error instanceof PluginError) fail('unreachable', error.message);
        throw error;
      }
    }
    // Read again, as another request may have grabbed it while the client answered.
    const now = active();
    if (now.some(({ id }) => !lost.includes(id))) {
      fail('conflict', 'This release has already been grabbed');
    }
    for (const { id } of now) {
      store.grabs.update(id, { status: 'failed', error: 'Its torrent is not in qBittorrent' });
    }
  }

  async #search(
    loaded: Loaded,
    options: {
      signal?: AbortSignal;
      stopWhenFound?: boolean;
      onProgress?: (run: Run) => void;
    },
  ): Promise<Run> {
    const { item, module, scope } = loaded;
    const { fanOut } = this.#deps;
    const { providers } = this.#providersFor(item.title.mediaType);
    const statuses = new Map(
      providers.map(({ indexerId }) => [indexerId, this.#indexerSearch(indexerId)]),
    );
    const found = new Map<ReleaseId, Found>();
    const context = this.#context(loaded);
    const language = this.#deps.language?.forSearch(item, scope);
    const signal = options.signal ? { signal: options.signal } : {};
    let evaluation = evaluate([], context);
    const snapshot = (): Run => ({
      found: [...found.values()],
      indexers: [...statuses.values()],
      evaluation,
      language,
    });

    const queries = module.buildQueries(item, scope);
    for (const [index, query] of queries.entries()) {
      const last = index === queries.length - 1;
      const { results } = await fanOut(providers, query, {
        ...(options.signal && { signal: options.signal }),
        onOutcome: ({ indexerId, status, error }) => {
          const current = statuses.get(indexerId);
          if (!current || current.status === 'failed') return;
          if (status === 'failed') {
            const message = error?.message || 'The indexer failed';
            statuses.set(indexerId, { ...current, status: 'failed', error: message });
          } else if (last) statuses.set(indexerId, { ...current, status: 'done' });
          options.onProgress?.(snapshot());
        },
      });
      for (const result of results) {
        const parsed = module.parser.parse(result.releaseName);
        const match = module.matchRelease(parsed, item);
        const release = this.#record(result, parsed, item, match);
        if (!found.has(release.id)) found.set(release.id, { release, match });
      }
      evaluation = language
        ? await language.evaluate([...found.values()], context, signal)
        : evaluate([...found.values()], context);
      if (options.stopWhenFound && evaluation.entries.length > 0) break;
      if (!last) options.onProgress?.(snapshot());
    }
    for (const [id, status] of statuses) {
      if (status.status === 'searching') statuses.set(id, { ...status, status: 'done' });
    }
    return snapshot();
  }

  /** Stores a release, with its title and season when it matched. */
  #record(
    result: IndexerResult,
    parsed: ParsedRelease,
    item: LibraryItem,
    match: ReleaseMatch,
  ): Release {
    const seasons = new Set(match.matches ? match.episodes.map(({ seasonId }) => seasonId) : []);
    const [seasonId] = seasons.size === 1 ? seasons : [];
    // A game's release that names no platform is for the one searched for, as only that platform's
    // categories were asked. The import files it under that platform.
    const platform = match.matches && parsed.platform === undefined ? item.platform : undefined;
    return this.#deps.store.releases.record({
      ...result,
      parsed: platform === undefined ? parsed : { ...parsed, platform },
      ...(match.matches && { titleId: item.title.id }),
      ...(seasonId && { seasonId }),
    });
  }

  /**
   * The indexers to search for a media type, in its order, and each one's place in it. Without an
   * order for the type, they keep the registry's order and all share one place.
   */
  #providersFor(mediaType: MediaType): {
    providers: IndexerProvider[];
    rank: (indexerId: IndexerId) => number;
  } {
    const { indexers, store, indexerOrder } = this.#deps;
    const providers = indexers.list();
    const stored = providers.flatMap(({ indexerId }) => store.indexers.get(indexerId) ?? []);
    const order = indexerOrder?.(mediaType, stored)?.map(({ id }) => id);
    if (!order) return { providers, rank: () => 0 };
    const rank = (indexerId: IndexerId) => {
      const place = order.indexOf(indexerId);
      return place === -1 ? order.length : place;
    };
    return {
      providers: providers.toSorted((a, b) => rank(a.indexerId) - rank(b.indexerId)),
      rank,
    };
  }

  #indexerSearch(indexerId: IndexerId): IndexerSearch {
    const name = this.#deps.store.indexers.get(indexerId)?.name ?? indexerId;
    return { indexerId, name, status: 'searching' };
  }

  #context({ item, scope }: Loaded): EvaluateContext {
    const { store } = this.#deps;
    return {
      item,
      scope,
      profile: this.#profileOf(item.title),
      minSeeders: (id) => store.indexers.get(id)?.minSeeders ?? defaultMinSeeders,
      blocklist: store.blocklist.list(),
      indexerRank: this.#providersFor(item.title.mediaType).rank,
      ...(this.#deps.reputation && { reputation: this.#deps.reputation }),
      now: this.#now,
    };
  }

  /** The title's profile, or the stored default HD-1080p profile of its kind. */
  #profileOf(title: Title): EvaluateContext['profile'] {
    const { qualityProfiles } = this.#deps.store;
    const own = title.qualityProfileId && qualityProfiles.get(title.qualityProfileId);
    if (own) return own;
    const builtIn = defaultProfiles(title.mediaType);
    const fallback =
      builtIn.find(({ name }) => name === defaultProfileName(title.mediaType)) ?? builtIn[0];
    const stored = qualityProfiles.list().find(({ name }) => name === fallback?.name);
    return stored ?? fallback ?? { allowedQualities: [], sizeLimits: [] };
  }

  /** The item as its module fills it in for a search, such as a game with its name from IGDB. */
  async #prepared(loaded: Loaded, signal: AbortSignal | undefined): Promise<Loaded> {
    const { module } = loaded;
    if (!module.prepare) return loaded;
    const item = await module.prepare(loaded.item, 'search', signal ? { signal } : {});
    return { ...loaded, item };
  }

  #itemOf(title: Title): LibraryItem {
    return { title, episodes: this.#deps.store.episodes.listByTitle(title.id) };
  }

  #load(target: SearchTarget): Loaded {
    const { store, modules } = this.#deps;
    const title = store.titles.get(target.titleId) ?? fail('not_found', 'No such title');
    const module =
      modules.get(title.mediaType) ??
      fail('unsupported', `Searching for ${title.mediaType} is not built yet`);
    // A game's search is for the platform chosen, if one was.
    const item = {
      ...this.#itemOf(title),
      ...(target.platform !== undefined && { platform: target.platform }),
    };
    return { item, module, scope: this.#scopeOf(target, item) };
  }

  #scopeOf(target: SearchTarget, item: LibraryItem): SearchScope {
    if (target.episodeId) {
      const episode =
        item.episodes.find(({ id }) => id === target.episodeId) ??
        fail('not_found', 'No such episode');
      return { kind: 'episode', episode };
    }
    if (target.seasonId) {
      const { seasonId } = target;
      const season = this.#deps.store.seasons.get(seasonId);
      const seasonNumber =
        item.episodes.find((e) => e.seasonId === seasonId)?.seasonNumber ??
        (season?.titleId === item.title.id ? season.seasonNumber : undefined) ??
        fail('not_found', 'No such season');
      return { kind: 'season', seasonNumber };
    }
    return { kind: 'title' };
  }

  /** The narrowest scope a release covers: its episode, its season, or the title. */
  #scopeOfRelease(item: LibraryItem, release: Release): SearchScope {
    const { seasons, episodes } = release.parsed;
    if (seasons.length === 1 && episodes.length === 1) {
      const episode = item.episodes.find(
        (e) => e.seasonNumber === seasons[0] && e.episodeNumber === episodes[0],
      );
      if (episode) return { kind: 'episode', episode };
    }
    if (seasons.length === 1 && seasons[0] !== undefined) {
      return { kind: 'season', seasonNumber: seasons[0] };
    }
    return { kind: 'title' };
  }

  /** Whether the user is choosing for a title, or a grab for it is still downloading. */
  #busy(title: Title): boolean {
    const { store } = this.#deps;
    if (this.#attentionList.hasOpen(title.id, choiceKinds)) return true;
    const now = this.#now.getTime();
    return store.grabs.list({ titleId: title.id }).some((grab) => {
      if (grab.status !== 'pending' && grab.status !== 'sent') return false;
      const items = store.downloads.list({ grabId: grab.id });
      if (items.length === 0) return now - Date.parse(grab.createdAt) < lostGrabMs;
      return items.some(({ status }) => status !== 'imported' && status !== 'error');
    });
  }
}

/** Takes over a torrent the language check left stopped. One to be file checked stays stopped. */
async function adopt(
  client: DownloadClient,
  infoHash: InfoHash,
  { category, tags }: { category?: string; tags: string[] },
  options: { signal?: AbortSignal },
): Promise<void> {
  await client.removeTags(infoHash, [fileListTag], options);
  if (category) await client.setCategory(infoHash, category, options);
  await client.addTags(infoHash, tags, options);
  if (!tags.includes(fileCheckTag)) await client.start(infoHash, options);
}

/**
 * Takes on a torrent the client had before the grab, such as one left by a title removed from the
 * library. One outside ArrHub's categories belongs to another app: it only gets the tag, so its
 * files can be imported, and nothing else about it changes.
 */
async function adoptPresent(
  client: DownloadClient,
  infoHash: InfoHash,
  { category, tags }: { category?: string; tags: string[] },
  options: { signal?: AbortSignal },
): Promise<void> {
  await client.addTags(infoHash, tags, options);
  const [tag = ''] = tags;
  const [torrent] = await client.listByTag(tag, options);
  if (torrent?.category?.startsWith('arrhub-')) {
    await adopt(client, infoHash, { tags, ...(category && { category }) }, options);
  }
}

function fail(kind: OrchestratorError['kind'], message: string): never {
  throw new OrchestratorError(kind, message);
}
