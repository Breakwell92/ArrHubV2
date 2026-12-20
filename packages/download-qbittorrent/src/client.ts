import { setTimeout as sleep } from 'node:timers/promises';
import {
  InfoHashSchema,
  PluginError,
  type AddedTorrent,
  type AddTorrentRequest,
  type CallOptions,
  type DownloadClient,
  type InfoHash,
  type NetworkBinding,
  type SeedingLimits,
  type TorrentFile,
  type TorrentStatus,
} from '@arrhub/contracts';
import { z } from 'zod';
import { hashesOf, type SourceHashes } from './info-hash.js';
import { decode, Session, type SessionOptions } from './session.js';
import { TorrentSchema, toStatus, type Torrent } from './torrent.js';

export interface QbittorrentOptions extends SessionOptions {
  /** How often to look while waiting for a torrent or its metadata. Default 1 second. */
  pollMs?: number;
  /** How long an accepted torrent may take to show up. Default 15 seconds. */
  addTimeoutMs?: number;
}

const TorrentsSchema = z.array(TorrentSchema);
const CategoriesSchema = z.record(z.string(), z.unknown());
const FilesSchema = z.array(
  z.object({
    index: z.number().int(),
    name: z.string(),
    size: z.number(),
    priority: z.number(),
  }),
);
const PreferencesSchema = z.object({ current_network_interface: z.string() });
const InterfacesSchema = z.array(z.object({ value: z.string() }));

/** qBittorrent 4.6 and later, through its WebUI API. */
export class QbittorrentClient implements DownloadClient {
  readonly #session: Session;
  readonly #pollMs: number;
  readonly #addTimeoutMs: number;

  constructor(options: QbittorrentOptions) {
    this.#session = new Session(options);
    this.#pollMs = options.pollMs ?? 1000;
    this.#addTimeoutMs = options.addTimeoutMs ?? 15_000;
  }

  /** Always signs in again, so this is how to retry after a refused password. */
  async test(options?: CallOptions): Promise<void> {
    this.#session.reset();
    if (!(await this.#session.isApi(2, 9, options))) {
      throw new PluginError('bad_response', 'ArrHub needs qBittorrent 4.6 or later');
    }
  }

  async add(request: AddTorrentRequest, options?: CallOptions): Promise<AddedTorrent> {
    const signal = options?.signal;
    const { source, mode, category } = request;
    const hashes = hashesOf(source);
    const tags = joinTags(request.tags);

    // Adding a torrent that is there can merge the new trackers into it, so look first.
    const present = await this.#find(hashes, signal);
    if (present) return { infoHash: present.hash, alreadyPresent: true };

    // With a category name it doesn't accept, qBittorrent adds the torrent without one.
    if (category !== undefined) await this.#ensureCategory(category, signal);
    const { status, text } = await this.#session.request('torrents/add', {
      form: {
        ...(source.kind === 'magnet'
          ? { urls: source.magnetUri }
          : { torrents: new File([new Uint8Array(source.content)], 'arrhub.torrent') }),
        ...(category !== undefined && { category }),
        ...(tags && { tags }),
        stopCondition: mode === 'metadata_only' ? 'MetadataReceived' : 'None',
        // The user's default may be to add torrents stopped, and then a stop condition is ignored.
        paused: 'false',
        stopped: 'false',
      },
      allow: [409],
      signal,
    });

    // Up to 5.1 it answers `Ok.` or `Fails.`, and later versions answer with JSON or a 409.
    if (status === 409 || text.trim() === 'Fails.') {
      const other = await this.#find(hashes, signal);
      if (other) return { infoHash: other.hash, alreadyPresent: true };
      throw new PluginError('bad_response', 'qBittorrent rejected the torrent');
    }
    // It answers before the torrent is in its list, and until then every other call would miss it.
    const added = await this.#poll(this.#addTimeoutMs, signal, () => this.#find(hashes, signal));
    if (!added) throw new PluginError('bad_response', 'qBittorrent did not add the torrent');
    return { infoHash: added.hash, alreadyPresent: false };
  }

  getFiles(
    infoHash: InfoHash,
    options?: CallOptions & { waitMs?: number },
  ): Promise<TorrentFile[] | undefined> {
    const signal = options?.signal;
    return this.#poll(options?.waitMs ?? 0, signal, async () => {
      // Look it up each time, because its id can change when the metadata arrives.
      const { hash } = await this.#get(infoHash, signal);
      const path = 'torrents/files';
      const { status, text } = await this.#session.request(path, {
        query: { hash },
        allow: [404],
        signal,
      });
      if (status === 404) return undefined;
      const files = decode(path, FilesSchema, text);
      if (files.length === 0) return undefined;
      return files.map(({ index, name, size, priority }) => ({
        index,
        path: name,
        sizeBytes: size,
        wanted: priority > 0,
      }));
    });
  }

  async setWantedFiles(
    infoHash: InfoHash,
    fileIndexes: readonly number[],
    options?: CallOptions,
  ): Promise<void> {
    const signal = options?.signal;
    const files = await this.getFiles(infoHash, { signal });
    if (!files) throw new PluginError('bad_response', 'the torrent has no metadata yet');
    if (fileIndexes.some((index) => !files.some((file) => file.index === index))) {
      throw new PluginError('bad_response', 'the torrent has no file with that index');
    }
    const { hash } = await this.#get(infoHash, signal);
    // Add files before taking any away, so there is always something to download.
    for (const wanted of [true, false]) {
      const changed = files.filter(
        (file) => file.wanted !== wanted && fileIndexes.includes(file.index) === wanted,
      );
      if (changed.length === 0) continue;
      await this.#session.request('torrents/filePrio', {
        form: {
          hash,
          id: changed.map((file) => file.index).join('|'),
          priority: wanted ? '1' : '0',
        },
        signal,
      });
    }
  }

  async listByTag(tag: string, options?: CallOptions): Promise<TorrentStatus[]> {
    const torrents = await this.#list({ tag: joinTags([tag]) }, options?.signal);
    return torrents.map(toStatus);
  }

  async setCategory(infoHash: InfoHash, category: string, options?: CallOptions): Promise<void> {
    const signal = options?.signal;
    const torrent = await this.#find(toHashes(infoHash), signal);
    if (!torrent) return;
    await this.#ensureCategory(category, signal);
    await this.#session.request('torrents/setCategory', {
      form: { hashes: torrent.hash, category },
      signal,
    });
  }

  addTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void> {
    return this.#changeTags('torrents/addTags', infoHash, tags, options);
  }

  removeTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions): Promise<void> {
    return this.#changeTags('torrents/removeTags', infoHash, tags, options);
  }

  async start(infoHash: InfoHash, options?: CallOptions): Promise<void> {
    const signal = options?.signal;
    const torrent = await this.#find(toHashes(infoHash), signal);
    if (!torrent) return;
    // Renamed in 5.0.
    const path = (await this.#session.isApi(2, 11, options)) ? 'torrents/start' : 'torrents/resume';
    await this.#session.request(path, { form: { hashes: torrent.hash }, signal });
  }

  async remove(
    infoHash: InfoHash,
    { deleteData, signal }: CallOptions & { deleteData: boolean },
  ): Promise<void> {
    const torrent = await this.#find(toHashes(infoHash), signal);
    if (!torrent) return;
    await this.#session.request('torrents/delete', {
      form: { hashes: torrent.hash, deleteFiles: String(deleteData) },
      signal,
    });
  }

  async setSeedingLimits(
    infoHash: InfoHash,
    { ratio, minutes }: SeedingLimits,
    options?: CallOptions,
  ): Promise<void> {
    const signal = options?.signal;
    const ratioLimit = toLimit(ratio);
    // qBittorrent reads a fraction of a minute as 0, which would stop the torrent at once.
    const seedingTimeLimit = toLimit(minutes && Math.ceil(minutes));
    const torrent = await this.#find(toHashes(infoHash), signal);
    if (!torrent) return;
    await this.#session.request('torrents/setShareLimits', {
      form: {
        hashes: torrent.hash,
        ratioLimit,
        seedingTimeLimit,
        // It needs these every time, so send back what they are. The last two are new in 5.2 and
        // 5.3, and ignored before.
        inactiveSeedingTimeLimit: String(torrent.inactive_seeding_time_limit),
        shareLimitAction: torrent.share_limit_action ?? 'Default',
        shareLimitsMode: torrent.share_limits_mode ?? 'Default',
      },
      signal,
    });
  }

  async getNetworkBinding(options?: CallOptions): Promise<NetworkBinding | undefined> {
    const signal = options?.signal;
    const { current_network_interface: interfaceName } = await this.#session.json(
      'app/preferences',
      PreferencesSchema,
      { signal },
    );
    if (interfaceName === '') return undefined;
    // This lists only the interfaces that have an address.
    const up = await this.#session.json('app/networkInterfaceList', InterfacesSchema, { signal });
    return { interfaceName, isUp: up.some(({ value }) => value === interfaceName) };
  }

  async #changeTags(
    path: string,
    infoHash: InfoHash,
    tags: readonly string[],
    options: CallOptions | undefined,
  ): Promise<void> {
    const signal = options?.signal;
    const joined = joinTags(tags);
    // Asked to remove no tags, qBittorrent removes them all.
    if (joined === '') return;
    const torrent = await this.#find(toHashes(infoHash), signal);
    if (!torrent) return;
    await this.#session.request(path, { form: { hashes: torrent.hash, tags: joined }, signal });
  }

  async #ensureCategory(category: string, signal: AbortSignal | undefined): Promise<void> {
    const exists = async () => {
      const path = 'torrents/categories';
      return Object.hasOwn(await this.#session.json(path, CategoriesSchema, { signal }), category);
    };
    if (await exists()) return;
    const { status } = await this.#session.request('torrents/createCategory', {
      form: { category },
      allow: [400, 409],
      signal,
    });
    // Either it's a bad name, or something else has just created it.
    if (status >= 400 && !(await exists())) {
      throw new PluginError('bad_response', 'qBittorrent does not accept that category name');
    }
  }

  async #get(infoHash: InfoHash, signal: AbortSignal | undefined): Promise<Torrent> {
    const torrent = await this.#find(toHashes(infoHash), signal);
    if (!torrent) throw new PluginError('not_found', 'qBittorrent does not have that torrent');
    return torrent;
  }

  /**
   * qBittorrent's id for a torrent is its v2 hash, cut to 40 characters, or its v1 hash if that is
   * all it has. A hybrid torrent added by its v1 hash changes id when its metadata arrives. So when
   * no torrent has the id, look through the hashes of them all.
   */
  async #find(
    { v1, v2 }: SourceHashes,
    signal: AbortSignal | undefined,
  ): Promise<Torrent | undefined> {
    const ids = [v2?.slice(0, 40), v1].filter((id) => id !== undefined);
    const [torrent] = await this.#list({ hashes: ids.join('|') }, signal);
    if (torrent) return torrent;
    return (await this.#list({}, signal)).find(
      (other) =>
        (v1 !== undefined && other.infohash_v1 === v1) ||
        (v2 !== undefined && other.infohash_v2 === v2),
    );
  }

  #list(query: Record<string, string>, signal: AbortSignal | undefined): Promise<Torrent[]> {
    return this.#session.json('torrents/info', TorrentsSchema, { query, signal });
  }

  /** Tries at once, then again until there is a result or the time is up. */
  async #poll<T>(
    waitMs: number,
    signal: AbortSignal | undefined,
    attempt: () => Promise<T | undefined>,
  ): Promise<T | undefined> {
    const end = performance.now() + waitMs;
    for (;;) {
      const result = await attempt();
      const left = end - performance.now();
      if (result !== undefined || left <= 0) return result;
      try {
        await sleep(Math.min(this.#pollMs, left), undefined, signal && { signal });
      } catch (error) {
        // `sleep` rejects with an error of its own.
        signal?.throwIfAborted();
        throw error;
      }
    }
  }
}

/** Checks it too, because qBittorrent takes the hash `all` to mean every torrent. */
function toHashes(infoHash: InfoHash): SourceHashes {
  const hash = InfoHashSchema.safeParse(infoHash).data?.toLowerCase();
  if (hash === undefined) throw new PluginError('bad_response', 'that is not an info hash');
  return hash.length === 40 ? { v1: hash } : { v2: hash };
}

function joinTags(tags: readonly string[]): string {
  if (tags.some((tag) => tag.trim() === '' || tag.includes(','))) {
    throw new PluginError('bad_response', 'a tag cannot be empty or contain a comma');
  }
  return tags.join(',');
}

/** -1 is no limit, and -2 is the limit in qBittorrent's settings. */
function toLimit(limit: number | null | undefined): string {
  if (limit === undefined) return '-2';
  if (limit === null) return '-1';
  if (!Number.isFinite(limit) || limit < 0) {
    throw new PluginError('bad_response', 'a seeding limit must be 0 or more');
  }
  return String(limit);
}
