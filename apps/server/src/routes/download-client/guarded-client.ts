import { PluginError } from '@arrhub/contracts';
import type {
  AddedTorrent,
  AddTorrentRequest,
  CallOptions,
  CheckResult,
  DownloadClient,
  InfoHash,
  NetworkBinding,
  SeedingLimits,
  TorrentFile,
  TorrentStatus,
} from '@arrhub/contracts';
import { categoryPrefix, isOurCategory } from './settings.js';

/** A grab refused by the VPN check. Nothing was sent to the download client. */
export class VpnRefusedError extends PluginError {
  constructor(reason: string) {
    super('unreachable', `${reason}, so nothing was sent to qBittorrent`);
  }
}

const checkCategory = (category: string | undefined) => {
  if (category !== undefined && !isOurCategory(category)) {
    throw new PluginError(
      'bad_response',
      `ArrHub only uses categories that start with ${categoryPrefix}`,
    );
  }
};

/**
 * The download client as the rest of the server gets it. It runs the VPN check before every add,
 * and keeps to ArrHub's own categories.
 */
export class GuardedDownloadClient implements DownloadClient {
  constructor(
    private readonly inner: DownloadClient,
    private readonly beforeGrab: (options?: CallOptions) => Promise<CheckResult>,
  ) {}

  test(options?: CallOptions): Promise<void> {
    return this.inner.test(options);
  }

  async add(request: AddTorrentRequest, options?: CallOptions): Promise<AddedTorrent> {
    checkCategory(request.category);
    const check = await this.beforeGrab(options);
    if (!check.ok) throw new VpnRefusedError(check.message ?? 'The VPN check failed');
    return this.inner.add(request, options);
  }

  getFiles(
    infoHash: InfoHash,
    options?: CallOptions & { waitMs?: number },
  ): Promise<TorrentFile[] | undefined> {
    return this.inner.getFiles(infoHash, options);
  }

  setWantedFiles(
    infoHash: InfoHash,
    fileIndexes: readonly number[],
    options?: CallOptions,
  ): Promise<void> {
    return this.inner.setWantedFiles(infoHash, fileIndexes, options);
  }

  listByTag(tag: string, options?: CallOptions): Promise<TorrentStatus[]> {
    return this.inner.listByTag(tag, options);
  }

  async setCategory(infoHash: InfoHash, category: string, options?: CallOptions): Promise<void> {
    checkCategory(category);
    await this.inner.setCategory(infoHash, category, options);
  }

  addTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void> {
    return this.inner.addTags(infoHash, tags, options);
  }

  removeTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void> {
    return this.inner.removeTags(infoHash, tags, options);
  }

  start(infoHash: InfoHash, options?: CallOptions): Promise<void> {
    return this.inner.start(infoHash, options);
  }

  remove(infoHash: InfoHash, options: CallOptions & { deleteData: boolean }): Promise<void> {
    return this.inner.remove(infoHash, options);
  }

  setSeedingLimits(
    infoHash: InfoHash,
    limits: SeedingLimits,
    options?: CallOptions,
  ): Promise<void> {
    return this.inner.setSeedingLimits(infoHash, limits, options);
  }

  getNetworkBinding(options?: CallOptions): Promise<NetworkBinding | undefined> {
    return this.inner.getNetworkBinding(options);
  }
}
