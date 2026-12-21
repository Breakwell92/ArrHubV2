import type { DownloadItem, DownloadItemStatus, InfoHash } from '../domain/index.js';
import type { CallOptions } from './common.js';
import type { TorrentSource } from './indexer.js';

export interface AddTorrentRequest {
  source: TorrentSource;
  /**
   * `metadata_only` fetches the file list and stops before any content downloads. In qBittorrent
   * that is `stopCondition=MetadataReceived`: a magnet added as stopped never gets its metadata.
   */
  mode: 'start' | 'metadata_only';
  /** Created if the client doesn't have it. */
  category?: string;
  tags: readonly string[];
}

export interface AddedTorrent {
  /**
   * The hash the client knows the torrent by, which every other method takes. For a v2 or hybrid
   * torrent this can differ from the release's hash.
   */
  infoHash: InfoHash;
  /** It was already in the client and is unchanged, so it isn't ours to remove. */
  alreadyPresent: boolean;
}

export interface FileEntry {
  /** Relative to the torrent or download folder, with `/` between folders. */
  path: string;
  sizeBytes: number;
}

export interface TorrentFile extends FileEntry {
  index: number;
  wanted: boolean;
}

export interface TorrentStatus extends Pick<
  DownloadItem,
  | 'infoHash'
  | 'torrentName'
  | 'sizeBytes'
  | 'downloadedBytes'
  | 'progress'
  | 'seeders'
  | 'leechers'
  | 'error'
> {
  /** `seeding` and `complete` have both finished; `complete` has also stopped seeding. */
  status: Exclude<DownloadItemStatus, 'imported'>;
  category?: string;
  tags: readonly string[];
  downloadBytesPerSecond: number;
  /** Absent when the client can't tell. */
  etaSeconds?: number;
  /** Uploaded over downloaded. Absent when the client can't tell. */
  ratio?: number;
  /** How long it has seeded in all. Absent when the client can't tell. */
  seedingSeconds?: number;
  /** Paths as the client sees them, which may not be how ArrHub sees them. */
  savePath: string;
  /** The torrent's own file or folder. Absent until its metadata arrives. */
  contentPath?: string;
}

/** For each limit, `null` means none, and leaving it out means the client's own default. */
export interface SeedingLimits {
  ratio?: number | null;
  minutes?: number | null;
}

export interface NetworkBinding {
  interfaceName: string;
  /** Whether the interface exists and has an address where the client runs. */
  isUp: boolean;
}

/** Unless a method says otherwise, a hash the client doesn't know is ignored. */
export interface DownloadClient {
  /** Resolves when the client works, and rejects with a `PluginError` when it doesn't. */
  test(options?: CallOptions): Promise<void>;
  add(request: AddTorrentRequest, options?: CallOptions): Promise<AddedTorrent>;
  /**
   * Waits up to `waitMs` (default 0) for metadata, and returns nothing if it hasn't arrived.
   * Rejects with `not_found` for an unknown hash.
   */
  getFiles(
    infoHash: InfoHash,
    options?: CallOptions & { waitMs?: number },
  ): Promise<TorrentFile[] | undefined>;
  /** Downloads only these files. Needs metadata. Rejects with `not_found` for an unknown hash. */
  setWantedFiles(
    infoHash: InfoHash,
    fileIndexes: readonly number[],
    options?: CallOptions,
  ): Promise<void>;
  listByTag(tag: string, options?: CallOptions): Promise<TorrentStatus[]>;
  /** Creates the category if the client doesn't have it. */
  setCategory(infoHash: InfoHash, category: string, options?: CallOptions): Promise<void>;
  addTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void>;
  removeTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void>;
  start(infoHash: InfoHash, options?: CallOptions): Promise<void>;
  remove(infoHash: InfoHash, options: CallOptions & { deleteData: boolean }): Promise<void>;
  setSeedingLimits(infoHash: InfoHash, limits: SeedingLimits, options?: CallOptions): Promise<void>;
  /** The interface the client is bound to, or nothing when it uses any. For the VPN check. */
  getNetworkBinding(options?: CallOptions): Promise<NetworkBinding | undefined>;
}
