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
  /** Put on every torrent the stage adds, so leftovers can be found. */
  tags?: readonly string[];
  now?: () => Date;
}

/** A torrent kept stopped after its look, for the grab that follows. */
export interface HeldTorrent {
  infoHash: InfoHash;
  files: TorrentFile[];
}

export const defaultFileListTimeoutMs = 60_000;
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
 */
export class TorrentFileListStage implements LanguageStagePlugin {
  readonly id = 'file_list' as const;
  readonly costTier = 2;
  readonly #client: () => DownloadClient | undefined;
  readonly #torrent: FileListStageOptions['torrent'];
  readonly #timeoutMs: () => number | undefined;
  readonly #slots: Slots;
  readonly #holdMs: number;
  readonly #pollMs: number;
  readonly #tags: readonly string[];
  readonly #now: () => Date;
  readonly #wanted = new Set<ReleaseId>();
  readonly #held = new Map<ReleaseId, { torrent: HeldTorrent; drop: () => Promise<void> }>();

  constructor(options: FileListStageOptions) {
    this.#client = options.client;
    this.#torrent = options.torrent;
    this.#timeoutMs = options.timeoutMs ?? (() => undefined);
    this.#slots = new Slots(options.concurrency ?? 2);
    this.#holdMs = options.holdMs ?? 10 * 60_000;
    this.#pollMs = options.pollMs ?? 1000;
    this.#tags = options.tags ?? [fileListTag];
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
    return held?.torrent;
  }

  /** Removes a held torrent from the client. */
  async drop(releaseId: ReleaseId): Promise<void> {
    this.#wanted.delete(releaseId);
    const held = this.#held.get(releaseId);
    this.#held.delete(releaseId);
    await held?.drop();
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
    const added = await client.add({ source, mode: 'metadata_only', tags: this.#tags }, { signal });
    const { infoHash } = added;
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
      if (!added.alreadyPresent && !held) await remove(client, infoHash);
    }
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
    this.#held.set(releaseId, {
      torrent,
      drop: () => {
        clearTimeout(timer);
        return remove(client, torrent.infoHash);
      },
    });
  }
}

/** Removes a torrent the stage added. A failure is left for whatever cleans up by tag. */
async function remove(client: DownloadClient, infoHash: InfoHash): Promise<void> {
  try {
    await client.remove(infoHash, { deleteData: true });
  } catch (error) {
    if (!(error instanceof PluginError)) throw error;
  }
}
