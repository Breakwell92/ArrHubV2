// Applies the one seeding target to ArrHub's imported torrents, and removes each that reaches it.
// The library keeps its files: they are hard links or copies.
import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DownloadClient,
  DownloadItem,
  GrabId,
  SeedingLimits,
  TorrentStatus,
} from '@arrhub/contracts';
import { grabTag } from '@arrhub/search';
import { inside, mapPath } from '../paths.js';
import type { PathMapping } from '../paths.js';
import { isOurs, sameHash } from '../failures/ports.js';
import type { FailureDeps } from '../failures/ports.js';

/** From the general settings. Absent means no limit. */
export interface SeedTarget {
  seedRatio?: number;
  seedMinutes?: number;
}

export type SeedingDeps = Omit<FailureDeps, 'searchAgain'> & {
  target(): SeedTarget;
  pathMappings(): readonly PathMapping[];
};

export class SeedingCleaner {
  readonly #deps: SeedingDeps;
  /** The limits last set on each torrent, by lower-case hash. */
  readonly #applied = new Map<string, string>();

  constructor(deps: SeedingDeps) {
    this.#deps = deps;
  }

  get #now(): number {
    return (this.#deps.now?.() ?? new Date()).getTime();
  }

  /**
   * Sets the target on each imported torrent still in qBittorrent, which stops it there, and
   * removes those that have stopped or seeded long enough. A torrent gone from qBittorrent has its
   * download path cleared, so it is not asked about again.
   */
  async check(options: CallOptions = {}): Promise<void> {
    const { store } = this.#deps;
    const client = this.#deps.client();
    if (!client) return;
    const target = this.#deps.target();
    const { seedRatio, seedMinutes } = target;
    const limits: SeedingLimits = { ratio: seedRatio ?? null, minutes: seedMinutes ?? null };
    const hasTarget = seedRatio !== undefined || seedMinutes !== undefined;

    const byGrab = new Map<GrabId, DownloadItem[]>();
    for (const item of store.downloads.list({ statuses: ['imported'] })) {
      if (item.downloadPath === undefined) continue;
      byGrab.set(item.grabId, [...(byGrab.get(item.grabId) ?? []), item]);
    }
    for (const [grabId, items] of byGrab) {
      options.signal?.throwIfAborted();
      try {
        const torrents = await client.listByTag(grabTag(grabId), options);
        for (const item of items) {
          const torrent = torrents.find((t) => sameHash(t.infoHash, item.infoHash));
          if (!torrent) {
            this.#gone(item);
            continue;
          }
          if (!isOurs(torrent, grabId)) continue;
          await this.#apply(client, torrent, limits, options);
          if (hasTarget && this.#reached(item, torrent, target)) {
            await this.#remove(client, grabId, item, torrent, options);
          }
        }
      } catch (error) {
        if (error instanceof PluginError) return;
        throw error;
      }
    }
  }

  async #apply(
    client: DownloadClient,
    torrent: TorrentStatus,
    limits: SeedingLimits,
    options: CallOptions,
  ): Promise<void> {
    const key = torrent.infoHash.toLowerCase();
    const wanted = JSON.stringify(limits);
    if (this.#applied.get(key) === wanted) return;
    await client.setSeedingLimits(torrent.infoHash, limits, options);
    this.#applied.set(key, wanted);
  }

  /**
   * qBittorrent stops a torrent at its limits. The ratio and time are also checked here, with the
   * time from the import when qBittorrent doesn't say how long it seeded.
   */
  #reached(item: DownloadItem, torrent: TorrentStatus, target: SeedTarget): boolean {
    if (torrent.status === 'complete') return true;
    if (torrent.status !== 'seeding') return false;
    const { seedRatio, seedMinutes } = target;
    if (seedRatio !== undefined && torrent.ratio !== undefined && torrent.ratio >= seedRatio) {
      return true;
    }
    if (seedMinutes === undefined) return false;
    if (torrent.seedingSeconds !== undefined) return torrent.seedingSeconds >= seedMinutes * 60;
    const record = this.#deps.store.imports.get(item.id);
    const since = Date.parse(
      record && 'result' in record ? record.result.createdAt : item.updatedAt,
    );
    return this.#now - since >= seedMinutes * 60_000;
  }

  async #remove(
    client: DownloadClient,
    grabId: GrabId,
    item: DownloadItem,
    torrent: TorrentStatus,
    options: CallOptions,
  ): Promise<void> {
    const { store, log } = this.#deps;
    const record = store.imports.get(item.id);
    const files = record && 'result' in record ? record.result.files : [];
    const content = mapPath(torrent.contentPath ?? torrent.savePath, this.#deps.pathMappings());
    // A library file inside the download would go with its data, so only the torrent goes.
    const deleteData = !files.some(({ destinationPath }) => inside(content, destinationPath));
    await client.remove(torrent.infoHash, { ...options, deleteData });
    this.#gone(item);
    log?.info({ grabId, infoHash: torrent.infoHash, deleteData }, 'seeding done, torrent removed');
  }

  #gone(item: DownloadItem): void {
    this.#deps.store.downloads.update(item.id, { downloadPath: null });
    this.#applied.delete(item.infoHash.toLowerCase());
  }
}
