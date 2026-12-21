// Finds ArrHub's downloads that stall or fail, removes them, blocklists the release and searches
// again. Only torrents in an `arrhub-` category with the grab's tag are ever removed.
import { PluginError } from '@arrhub/contracts';
import type {
  BlocklistReason,
  CallOptions,
  DownloadClient,
  DownloadItem,
  Grab,
  GrabId,
  HistoryEvent,
  QueueItem,
  Release,
  SearchTarget,
  TorrentStatus,
} from '@arrhub/contracts';
import { grabTag } from '@arrhub/search';
import { queuePick } from '../queue-pick.js';
import { isOurs } from './ports.js';
import type { FailureDeps, FailureStore } from './ports.js';

/** How long a download may go wrong before it is given up on. */
export interface FailureTimeouts {
  /**
   * A torrent with no file list yet, counted from the grab, or from when it was first seen out of
   * qBittorrent's queue if that is later.
   */
  noMetadataMs: number;
  /** A torrent that is downloading or stalled with no new bytes. */
  noProgressMs: number;
  /** A torrent that qBittorrent keeps in its error state. */
  errorMs: number;
}

export const failureTimeouts: FailureTimeouts = {
  noMetadataMs: 60 * 60_000,
  noProgressMs: 6 * 60 * 60_000,
  errorMs: 15 * 60_000,
};

/** A failure that can't go ahead. */
export class FailureError extends Error {
  override readonly name = 'FailureError';

  constructor(
    readonly kind: 'not_found' | 'unreachable',
    message: string,
  ) {
    super(message);
  }
}

interface Problem {
  reason: BlocklistReason;
  message: string;
  history: HistoryEvent['type'];
}

interface Watch {
  bytes: number;
  /** When it last got new bytes, or last waited. */
  since: number;
  /** When it was first seen out of the queue. Unset while queued. */
  activeSince?: number;
  errorSince?: number;
}

const describe = (ms: number): string =>
  ms >= 2 * 3_600_000 ? `${String(ms / 3_600_000)} hours` : `${String(ms / 60_000)} minutes`;

export class FailureHandler {
  readonly #deps: FailureDeps;
  readonly #timeouts: FailureTimeouts;
  /** When each torrent last got new bytes, by lower-case hash. Starts again on a restart. */
  readonly #watch = new Map<string, Watch>();

  constructor(deps: FailureDeps, timeouts: Partial<FailureTimeouts> = {}) {
    this.#deps = deps;
    this.#timeouts = { ...failureTimeouts, ...timeouts };
  }

  get #now(): number {
    return (this.#deps.now?.() ?? new Date()).getTime();
  }

  /** Looks at every grab still downloading, and fails those that stalled or errored. */
  async check(options: CallOptions = {}): Promise<void> {
    const client = this.#deps.client();
    if (!client) return;
    const seen = new Set<string>();
    for (const grab of this.#deps.store.grabs.list({ status: 'sent' })) {
      options.signal?.throwIfAborted();
      let torrents: TorrentStatus[];
      try {
        torrents = await client.listByTag(grabTag(grab.id), options);
      } catch (error) {
        // The importer's poll says when qBittorrent is down.
        if (error instanceof PluginError) return;
        throw error;
      }
      for (const torrent of torrents.filter((t) => isOurs(t, grab.id))) {
        seen.add(torrent.infoHash.toLowerCase());
        const problem = this.#problemOf(grab, torrent);
        if (!problem) continue;
        try {
          await this.#fail(grab, problem, client, options);
        } catch (error) {
          if (!(error instanceof FailureError)) throw error;
          this.#deps.log?.warn(
            { err: error, grabId: grab.id },
            'a failed download was not removed',
          );
        }
        break;
      }
    }
    for (const key of this.#watch.keys()) if (!seen.has(key)) this.#watch.delete(key);
  }

  /**
   * Fails a grab whose files turned out wrong: removes its torrents with their data, blocklists
   * the release and searches again. The language engine calls this for a file in the wrong
   * language, with `keepTorrent` so the files stay until the person chooses "keep anyway" or
   * "search again". Imported library files stay.
   */
  async failRelease(
    grabId: GrabId,
    reason: string,
    options: CallOptions & { blocklistReason?: BlocklistReason; keepTorrent?: boolean } = {},
  ): Promise<void> {
    const { blocklistReason = 'bad_language', keepTorrent = false, ...callOptions } = options;
    const grab = this.#deps.store.grabs.get(grabId) ?? fail('not_found', 'There is no such grab');
    const problem: Problem = { reason: blocklistReason, message: reason, history: 'blocklisted' };
    await this.#fail(grab, problem, keepTorrent ? undefined : this.#deps.client(), callOptions);
  }

  #problemOf(grab: Grab, torrent: TorrentStatus): Problem | undefined {
    const now = this.#now;
    const key = torrent.infoHash.toLowerCase();
    let watch = this.#watch.get(key);
    if (!watch) {
      watch = { bytes: torrent.downloadedBytes, since: now };
      this.#watch.set(key, watch);
    } else if (watch.bytes !== torrent.downloadedBytes) {
      watch.bytes = torrent.downloadedBytes;
      watch.since = now;
      delete watch.errorSince;
    }
    // Waiting for a download slot is not stalling: both clocks wait with it.
    if (torrent.status === 'queued') {
      watch.since = now;
      delete watch.activeSince;
      delete watch.errorSince;
      return undefined;
    }
    watch.activeSince ??= now;
    const { noMetadataMs, noProgressMs, errorMs } = this.#timeouts;
    if (torrent.status === 'error') {
      watch.errorSince ??= now;
      if (now - watch.errorSince < errorMs) return undefined;
      const message = `qBittorrent reported an error for ${describe(errorMs)}: ${torrent.error ?? 'no details'}`;
      return { reason: 'other', message, history: 'download_failed' };
    }
    delete watch.errorSince;
    // Paused by hand, checking or finished: the clock starts again.
    if (torrent.status !== 'downloading' && torrent.status !== 'stalled') {
      watch.since = now;
      return undefined;
    }
    // qBittorrent reports no size until the file list arrives.
    if (torrent.sizeBytes === 0) {
      const since = Math.max(Date.parse(grab.createdAt), watch.activeSince);
      if (now - since < noMetadataMs) return undefined;
      const message = `No file list after ${describe(noMetadataMs)}`;
      return { reason: 'no_seeds', message, history: 'download_failed' };
    }
    if (now - watch.since < noProgressMs) return undefined;
    const message = `No progress for ${describe(noProgressMs)}`;
    return { reason: 'no_seeds', message, history: 'download_failed' };
  }

  /**
   * Removes the grab's torrents with their data first, so nothing is recorded if qBittorrent
   * can't be reached. Then blocklists, records, announces and searches again.
   */
  async #fail(
    grab: Grab,
    problem: Problem,
    client: DownloadClient | undefined,
    options: CallOptions,
  ): Promise<void> {
    const { store, events, log } = this.#deps;
    if (client) {
      try {
        const torrents = await client.listByTag(grabTag(grab.id), options);
        for (const torrent of torrents.filter((t) => isOurs(t, grab.id))) {
          await client.remove(torrent.infoHash, { ...options, deleteData: true });
          this.#watch.delete(torrent.infoHash.toLowerCase());
        }
      } catch (error) {
        if (error instanceof PluginError) fail('unreachable', error.message);
        throw error;
      }
    }
    const release = store.releases.get(grab.releaseId);
    const name = release?.releaseName ?? 'The release';
    const shown = `${problem.message}. Blocklisted, and searching again`;
    const changed = store.transaction(() => {
      if (release && !blocked(store, release)) {
        store.blocklist.add({
          releaseId: release.id,
          releaseName: release.releaseName,
          titleId: grab.titleId,
          reason: problem.reason,
          note: problem.message,
        });
      }
      store.grabs.update(grab.id, { status: 'failed', error: problem.message });
      const items = store.downloads
        .list({ grabId: grab.id })
        .filter(({ status }) => status !== 'imported')
        .map((item) => store.downloads.update(item.id, { status: 'error', error: shown }) ?? item);
      const event = { titleId: grab.titleId, releaseId: grab.releaseId, grabId: grab.id };
      if (problem.history !== 'blocklisted') {
        store.history.add({
          ...event,
          type: problem.history,
          message: `${name}: ${problem.message}`,
        });
      }
      store.history.add({
        ...event,
        type: 'blocklisted',
        message: `Blocklisted ${name}: ${problem.message}`,
      });
      return items;
    });
    log?.info({ grabId: grab.id, reason: problem.reason }, problem.message);
    if (changed.length > 0) {
      events.publish({
        type: 'queue_progress',
        items: changed.map((item) => queueItem(store, item)),
        removed: [],
      });
    }
    this.#deps.searchAgain(targetOf(store, grab, release));
  }
}

function fail(kind: FailureError['kind'], message: string): never {
  throw new FailureError(kind, message);
}

const blocked = (store: FailureStore, release: Release) =>
  store.blocklist.find({
    releaseName: release.releaseName,
    indexerId: release.indexerId,
    ...(release.infoHash !== undefined && { infoHash: release.infoHash }),
  }) !== undefined;

/** A download as the queue shows it. It has stopped, so it has no speed. */
export const queueItem = (store: FailureStore, item: DownloadItem): QueueItem => {
  const record = store.imports.get(item.id);
  return {
    ...item,
    titleName: store.titles.get(item.titleId)?.title ?? item.torrentName,
    downloadBytesPerSecond: 0,
    ...(record && 'result' in record && { importResult: record.result }),
    ...queuePick(store, item),
  };
};

/** The narrowest search that covers the release: its episode, its season, or the title. */
export const targetOf = (
  store: Pick<FailureStore, 'episodes'>,
  grab: Pick<Grab, 'titleId'>,
  release: Release | undefined,
): SearchTarget => {
  const target: SearchTarget = { titleId: grab.titleId };
  if (!release) return target;
  const { seasons, episodes, absoluteEpisodes } = release.parsed;
  const all = () => store.episodes.listByTitle(grab.titleId);
  if (seasons.length === 1 && episodes.length === 1) {
    const episode = all().find(
      (e) => e.seasonNumber === seasons[0] && e.episodeNumber === episodes[0],
    );
    if (episode) return { ...target, episodeId: episode.id };
  }
  // Anime is often named by its absolute number alone, such as "Title - 02".
  if (seasons.length === 0 && episodes.length === 0 && absoluteEpisodes.length === 1) {
    const episode = all().find((e) => e.absoluteNumber === absoluteEpisodes[0]);
    if (episode) return { ...target, episodeId: episode.id };
  }
  return release.seasonId ? { ...target, seasonId: release.seasonId } : target;
};
