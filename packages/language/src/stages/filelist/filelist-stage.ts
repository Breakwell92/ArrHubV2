import { LanguageSignalSchema, PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DownloadClient,
  InfoHash,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
  ReleaseId,
  TorrentFile,
  TorrentSource,
} from '@arrhub/contracts';
import { readFiles } from './files.js';
import { Slots, sleep } from './slots.js';

export interface FileListStageOptions {
  /** The download client, or undefined when none is set up. */
  client: () => DownloadClient | undefined;
  /**
   * The download client for `sweep`, which only lists and removes torrents. `client` by default.
   */
  sweepClient?: () => DownloadClient | undefined;
  /** The release's torrent or magnet, through its indexer. Undefined when it can't be had. */
  torrent: (
    release: LanguageStageRelease,
    options?: CallOptions,
  ) => Promise<TorrentSource | undefined>;
  /** How long one look may take, waiting for a turn included. Read each time. 60 seconds by default. */
  timeoutMs?: () => number | undefined;
  /** How many torrents to look inside at once. 2 by default. */
  concurrency?: number;
  /** How long a held torrent waits to be taken before it is removed. 10 minutes by default. */
  holdMs?: number;
  /** Between asks for the file list, when the client answers at once. 1 second by default. */
  pollMs?: number;
  /** Put on every torrent the stage adds, so leftovers can be found. The first is swept. */
  tags?: readonly string[];
  /**
   * How long `sweep` leaves a leftover it can't yet be sure of, one it saw while a torrent was
   * being added. Never less than the timeout. 2 minutes by default.
   */
  graceMs?: number;
  now?: () => Date;
}

/** A torrent kept stopped after its look, for the grab that follows. */
export interface HeldTorrent {
  infoHash: InfoHash;
  files: TorrentFile[];
}

export const defaultFileListTimeoutMs = 60_000;
export const defaultSweepGraceMs = 2 * 60_000;
export const fileListTag = 'arrhub-file-list';
const maxEvidenceLength = 500;

class TimedOut extends Error {}

/**
 * Stage 3: looks inside the torrent before any of it downloads. It adds the torrent to the download
 * client to stop once its metadata arrives, reads the file list, then removes it. The pipeline only
 * runs it while stages 1 and 2 are unsure. It calls no model, and the file list it finds is for the
 * AI judge.
 *
 * A look that takes longer than the timeout says nothing, by throwing `PluginError`, so the
 * pipeline doesn't cache a verdict without it. A torrent that was already in the client is read but
 * never removed.
 *
 * For a grab that follows, call `hold` before judging: the torrent then stays stopped in the client
 * until `take` hands it over or `holdMs` passes.
 *
 * `sweep` removes what a crash, a failed removal or an abort left behind: torrents with the stage's
 * tag that it isn't looking inside, holding, or handing over.
 */
export class TorrentFileListStage implements LanguageStagePlugin {
  readonly id = 'file_list' as const;
  readonly costTier = 2;
  readonly #client: () => DownloadClient | undefined;
  readonly #sweepClient: () => DownloadClient | undefined;
  readonly #torrent: FileListStageOptions['torrent'];
  readonly #timeoutMs: () => number | undefined;
  readonly #slots: Slots;
  readonly #holdMs: number;
  readonly #pollMs: number;
  readonly #tags: readonly string[];
  readonly #graceMs: number;
  readonly #now: () => Date;
  readonly #wanted = new Set<ReleaseId>();
  readonly #held = new Map<
    ReleaseId,
    { torrent: HeldTorrent; client: DownloadClient; timer: ReturnType<typeof setTimeout> }
  >();
  /** Torrents being looked inside, by lower-case hash, with how many looks have each. */
  readonly #looking = new Map<string, number>();
  /** Taken torrents, by lower-case hash, until the grab has had time to make them its own. */
  readonly #handedOver = new Map<string, number>();
  /** Leftovers `sweep` saw while an add was running, by lower-case hash, with when. */
  readonly #seen = new Map<string, number>();
  /** Adds running now, and how many have begun, so `sweep` knows when a list can be trusted. */
  #adding = 0;
  #addsBegun = 0;
  #sweeping: Promise<InfoHash[]> | undefined;

  constructor(options: FileListStageOptions) {
    this.#client = options.client;
    this.#sweepClient = options.sweepClient ?? options.client;
    this.#torrent = options.torrent;
    this.#timeoutMs = options.timeoutMs ?? (() => undefined);
    this.#slots = new Slots(options.concurrency ?? 2);
    this.#holdMs = options.holdMs ?? 10 * 60_000;
    this.#pollMs = options.pollMs ?? 1000;
    this.#tags = options.tags ?? [fileListTag];
    this.#graceMs = options.graceMs ?? defaultSweepGraceMs;
    this.#now = options.now ?? (() => new Date());
  }

  /** Keeps the release's torrent stopped after its next look, instead of removing it. */
  hold(releaseId: ReleaseId): void {
    this.#wanted.add(releaseId);
  }

  /**
   * Hands over a held torrent, which the caller then starts or removes. Undefined when there is
   * none, such as when the look didn't run, failed, or found the torrent already in the client.
   */
  take(releaseId: ReleaseId): HeldTorrent | undefined {
    this.#wanted.delete(releaseId);
    const held = this.#held.get(releaseId);
    this.#held.delete(releaseId);
    if (!held) return undefined;
    clearTimeout(held.timer);
    // The grab takes the tag off. Until it has had time to, the sweep leaves the torrent alone.
    this.#handedOver.set(held.torrent.infoHash.toLowerCase(), Date.now() + this.#grace());
    return held.torrent;
  }

  /** Removes a held torrent from the client. */
  async drop(releaseId: ReleaseId): Promise<void> {
    this.#wanted.delete(releaseId);
    const held = this.#held.get(releaseId);
    this.#held.delete(releaseId);
    if (!held) return;
    clearTimeout(held.timer);
    await remove(held.client, held.torrent.infoHash);
  }

  /**
   * Removes, with their data, the torrents with the stage's tag that it isn't looking inside,
   * holding or handing over. Resolves with the hashes it removed. One that turns up while a torrent
   * is being added might be that torrent, whose hash isn't known yet, so it is left until a later
   * sweep finds it again after the grace period. A sweep already running is shared.
   */
  sweep(options?: CallOptions): Promise<InfoHash[]> {
    this.#sweeping ??= this.#sweep(options).finally(() => {
      this.#sweeping = undefined;
    });
    return this.#sweeping;
  }

  async evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
    options?: CallOptions,
  ): Promise<LanguageStageResult | undefined> {
    const client = this.#client();
    if (!client) return undefined;
    const timeoutMs = this.#timeoutMs() ?? defaultFileListTimeoutMs;
    const timeout = new AbortController();
    const timer = setTimeout(() => {
      timeout.abort(new TimedOut());
    }, timeoutMs);
    const caller = options?.signal;
    const signal = caller ? AbortSignal.any([caller, timeout.signal]) : timeout.signal;

    let files: TorrentFile[] | undefined;
    try {
      const free = await this.#slots.take(signal);
      try {
        files = await this.#look(client, release, timeoutMs, signal);
      } finally {
        free();
      }
    } catch (error) {
      if (timeout.signal.aborted && !caller?.aborted) {
        throw new PluginError(
          'unreachable',
          `no file list within ${String(timeoutMs / 1000)} seconds`,
        );
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (!files) return undefined;

    const reading = readFiles(files, context.expectedEpisodes);
    const findings = { files };
    if (!reading) return { findings };
    const evidence = reading.evidence.join('\n').slice(0, maxEvidenceLength);
    const languageSignal = LanguageSignalSchema.parse({
      stage: this.id,
      audioLanguages: reading.audio,
      subtitleLanguages: reading.subtitles,
      confidence: reading.confidence,
      reasons: reading.reasons,
      ...(evidence && { evidence }),
      checkedAt: this.#now().toISOString(),
    });
    return { signal: languageSignal, findings };
  }

  /** Adds the torrent, waits for its file list, then removes or holds it. */
  async #look(
    client: DownloadClient,
    release: LanguageStageRelease,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<TorrentFile[] | undefined> {
    const source = await this.#torrent(release, { signal });
    if (!source) return undefined;
    this.#adding += 1;
    this.#addsBegun += 1;
    let added: Awaited<ReturnType<DownloadClient['add']>>;
    try {
      added = await client.add({ source, mode: 'metadata_only', tags: this.#tags }, { signal });
    } finally {
      this.#adding -= 1;
    }
    const { infoHash } = added;
    const key = infoHash.toLowerCase();
    this.#looking.set(key, (this.#looking.get(key) ?? 0) + 1);
    this.#seen.delete(key);
    let held = false;
    try {
      const files = await this.#files(client, infoHash, Date.now() + timeoutMs, signal);
      if (!added.alreadyPresent && this.#wanted.has(release.id)) {
        this.#hold(release.id, { infoHash, files: files.map((file) => ({ ...file })) }, client);
        held = true;
      }
      return files;
    } finally {
      this.#wanted.delete(release.id);
      try {
        if (!added.alreadyPresent && !held) await remove(client, infoHash);
      } finally {
        const looks = (this.#looking.get(key) ?? 1) - 1;
        if (looks > 0) this.#looking.set(key, looks);
        else this.#looking.delete(key);
      }
    }
  }

  async #sweep(options?: CallOptions): Promise<InfoHash[]> {
    const client = this.#sweepClient();
    const [tag] = this.#tags;
    if (!client || tag === undefined) return [];
    const begun = this.#addsBegun;
    // No add ran while the list was made: every torrent of ours in it is one the stage knows.
    const quiet = () => this.#adding === 0 && this.#addsBegun === begun;
    const wasQuiet = quiet();
    const listed = await client.listByTag(tag, options);
    let trusted = wasQuiet && quiet();
    const now = Date.now();
    const grace = this.#grace();
    for (const [key, until] of this.#handedOver) if (until <= now) this.#handedOver.delete(key);
    const keys = new Set(listed.map(({ infoHash }) => infoHash.toLowerCase()));
    for (const key of this.#seen.keys()) if (!keys.has(key)) this.#seen.delete(key);

    const removed: InfoHash[] = [];
    for (const { infoHash } of listed) {
      const key = infoHash.toLowerCase();
      // Checked again before each removal: the stage may have started on it meanwhile.
      trusted &&= quiet();
      if (this.#tracks(key)) {
        this.#seen.delete(key);
        continue;
      }
      if (!trusted) {
        const seenAt = this.#seen.get(key);
        if (seenAt === undefined) this.#seen.set(key, now);
        if (seenAt === undefined || now - seenAt < grace) continue;
      }
      this.#seen.delete(key);
      if (await remove(client, infoHash, options)) removed.push(infoHash);
    }
    return removed;
  }

  /** Whether the stage is looking inside, holding or handing over the torrent. */
  #tracks(key: string): boolean {
    if (this.#looking.has(key) || this.#handedOver.has(key)) return true;
    for (const { torrent } of this.#held.values()) {
      if (torrent.infoHash.toLowerCase() === key) return true;
    }
    return false;
  }

  /** At least as long as an add can run, which the timeout bounds. */
  #grace(): number {
    return Math.max(this.#graceMs, this.#timeoutMs() ?? defaultFileListTimeoutMs);
  }

  /** Asks until the file list comes. The real client waits by itself; a fake answers at once. */
  async #files(
    client: DownloadClient,
    infoHash: InfoHash,
    deadline: number,
    signal: AbortSignal,
  ): Promise<TorrentFile[]> {
    for (;;) {
      const waitMs = Math.max(0, deadline - Date.now());
      const files = await client.getFiles(infoHash, { signal, waitMs });
      if (files?.length) return files;
      await sleep(this.#pollMs, signal);
    }
  }

  #hold(releaseId: ReleaseId, torrent: HeldTorrent, client: DownloadClient): void {
    const timer = setTimeout(() => void this.drop(releaseId), this.#holdMs);
    timer.unref();
    this.#held.set(releaseId, { torrent, client, timer });
  }
}

/** Removes a torrent the stage added. A failure is left for the next sweep. */
async function remove(
  client: DownloadClient,
  infoHash: InfoHash,
  options?: CallOptions,
): Promise<boolean> {
  try {
    await client.remove(infoHash, { ...options, deleteData: true });
    return true;
  } catch (error) {
    if (!(error instanceof PluginError)) throw error;
    return false;
  }
}
