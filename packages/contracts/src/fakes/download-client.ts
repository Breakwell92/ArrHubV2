import { InfoHashSchema, type InfoHash } from '../domain/index.js';
import {
  PluginError,
  type AddedTorrent,
  type AddTorrentRequest,
  type CallOptions,
  type DownloadClient,
  type NetworkBinding,
  type SeedingLimits,
  type TorrentFile,
  type TorrentSource,
  type TorrentStatus,
} from '../plugins/index.js';
import { Fake } from './fake.js';

interface FakeTorrent {
  stopOnMetadata: boolean;
  status: TorrentStatus;
  limits: SeedingLimits;
}

/**
 * Nothing moves by itself: a test sets a torrent's files with `setFiles` and its progress with
 * `update`. Until a torrent has files, its metadata hasn't arrived.
 */
export class FakeDownloadClient
  extends Fake<Exclude<keyof DownloadClient, symbol>>
  implements DownloadClient
{
  binding: NetworkBinding | undefined;
  /** Like qBittorrent's queue: a torrent started when this many download waits as `queued`. */
  downloadSlots: number | undefined;
  readonly #torrents = new Map<string, FakeTorrent>();
  readonly #files = new Map<string, TorrentFile[]>();
  readonly #fileHashes = new Map<string, InfoHash>();

  /** Sets a torrent's files, before or after it is added. */
  setFiles(infoHash: InfoHash, files: readonly { path: string; sizeBytes: number }[]): void {
    const key = infoHash.toLowerCase();
    this.#files.set(
      key,
      files.map(({ path, sizeBytes }, index) => ({ path, sizeBytes, index, wanted: true })),
    );
    this.#applyFiles(key);
  }

  update(infoHash: InfoHash, change: Partial<Omit<TorrentStatus, 'infoHash'>>): void {
    const torrent = this.#known(infoHash);
    torrent.status = { ...torrent.status, ...change };
  }

  /** The limits last set on a torrent. */
  getSeedingLimits(infoHash: InfoHash): SeedingLimits {
    return this.#known(infoHash).limits;
  }

  test(options?: CallOptions): Promise<void> {
    return this.respond('test', [], options, () => undefined);
  }

  add(request: AddTorrentRequest, options?: CallOptions): Promise<AddedTorrent> {
    return this.respond('add', [request], options, () => {
      const infoHash = this.#hash(request.source);
      const key = infoHash.toLowerCase();
      const present = this.#torrents.get(key);
      if (present) return { infoHash: present.status.infoHash, alreadyPresent: true };
      this.#torrents.set(key, {
        stopOnMetadata: request.mode === 'metadata_only',
        status: {
          infoHash,
          torrentName: infoHash,
          sizeBytes: 0,
          downloadedBytes: 0,
          progress: 0,
          status: 'downloading',
          ...(request.category === undefined ? {} : { category: request.category }),
          tags: [...request.tags],
          downloadBytesPerSecond: 0,
          savePath: '/downloads',
        },
        limits: {},
      });
      this.#applyFiles(key);
      return { infoHash, alreadyPresent: false };
    });
  }

  /** Answers at once, whatever `waitMs` is. */
  getFiles(
    infoHash: InfoHash,
    options?: CallOptions & { waitMs?: number },
  ): Promise<TorrentFile[] | undefined> {
    return this.respond('getFiles', [infoHash], options, () => {
      this.#known(infoHash);
      return this.#files.get(infoHash.toLowerCase())?.map((file) => ({ ...file }));
    });
  }

  setWantedFiles(
    infoHash: InfoHash,
    fileIndexes: readonly number[],
    options?: CallOptions,
  ): Promise<void> {
    return this.respond('setWantedFiles', [infoHash, fileIndexes], options, () => {
      this.#known(infoHash);
      const key = infoHash.toLowerCase();
      const files = this.#files.get(key);
      if (!files || fileIndexes.some((index) => files[index] === undefined)) {
        throw new PluginError('bad_response', 'no metadata yet, or no file with that index');
      }
      for (const file of files) file.wanted = fileIndexes.includes(file.index);
      this.#applyFiles(key);
    });
  }

  listByTag(tag: string, options?: CallOptions): Promise<TorrentStatus[]> {
    return this.respond('listByTag', [tag], options, () =>
      [...this.#torrents.values()]
        .filter(({ status }) => status.tags.includes(tag))
        .map(({ status }) => ({ ...status })),
    );
  }

  setCategory(infoHash: InfoHash, category: string, options?: CallOptions): Promise<void> {
    return this.respond('setCategory', [infoHash, category], options, () => {
      this.#change(infoHash, () => ({ category }));
    });
  }

  addTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void> {
    return this.respond('addTags', [infoHash, tags], options, () => {
      this.#change(infoHash, (status) => ({ tags: [...new Set([...status.tags, ...tags])] }));
    });
  }

  removeTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void> {
    return this.respond('removeTags', [infoHash, tags], options, () => {
      this.#change(infoHash, (status) => ({
        tags: status.tags.filter((tag) => !tags.includes(tag)),
      }));
    });
  }

  start(infoHash: InfoHash, options?: CallOptions): Promise<void> {
    return this.respond('start', [infoHash], options, () => {
      const full = this.downloadSlots !== undefined && this.#downloading() >= this.downloadSlots;
      this.#change(infoHash, ({ status, progress }) => {
        if (status === 'complete') return { status: 'seeding' };
        if (status !== 'paused') return {};
        if (progress === 1) return { status: 'seeding' };
        return { status: full ? 'queued' : 'downloading' };
      });
    });
  }

  remove(infoHash: InfoHash, options: CallOptions & { deleteData: boolean }): Promise<void> {
    const { deleteData } = options;
    return this.respond('remove', [infoHash, { deleteData }], options, () => {
      this.#torrents.delete(infoHash.toLowerCase());
    });
  }

  setSeedingLimits(
    infoHash: InfoHash,
    limits: SeedingLimits,
    options?: CallOptions,
  ): Promise<void> {
    return this.respond('setSeedingLimits', [infoHash, limits], options, () => {
      const torrent = this.#torrents.get(infoHash.toLowerCase());
      if (torrent) torrent.limits = { ...limits };
    });
  }

  getNetworkBinding(options?: CallOptions): Promise<NetworkBinding | undefined> {
    return this.respond('getNetworkBinding', [], options, () => this.binding);
  }

  #downloading(): number {
    return [...this.#torrents.values()].filter(({ status }) =>
      ['downloading', 'stalled'].includes(status.status),
    ).length;
  }

  #known(infoHash: InfoHash): FakeTorrent {
    const torrent = this.#torrents.get(infoHash.toLowerCase());
    if (!torrent) throw new PluginError('not_found', `no torrent ${infoHash}`);
    return torrent;
  }

  #change(infoHash: InfoHash, change: (status: TorrentStatus) => Partial<TorrentStatus>): void {
    const torrent = this.#torrents.get(infoHash.toLowerCase());
    if (torrent) torrent.status = { ...torrent.status, ...change(torrent.status) };
  }

  #applyFiles(key: string): void {
    const torrent = this.#torrents.get(key);
    const files = this.#files.get(key);
    if (!torrent || !files) return;
    if (torrent.stopOnMetadata) {
      torrent.stopOnMetadata = false;
      torrent.status.status = 'paused';
    }
    const wanted = files.filter((file) => file.wanted);
    torrent.status.sizeBytes = wanted.reduce((total, file) => total + file.sizeBytes, 0);
  }

  // A torrent file gets a made-up hash, the same one each time.
  #hash(source: TorrentSource): InfoHash {
    if (source.kind === 'magnet') {
      const hash = /xt=urn:btih:([0-9a-f]{40})(?:&|$)/i.exec(source.magnetUri)?.[1];
      if (!hash) throw new PluginError('bad_response', 'the fake needs a magnet with a hex hash');
      return InfoHashSchema.parse(hash);
    }
    const content = source.content.join();
    const hash =
      this.#fileHashes.get(content) ??
      InfoHashSchema.parse((this.#fileHashes.size + 1).toString(16).padStart(40, '0'));
    this.#fileHashes.set(content, hash);
    return hash;
  }
}
