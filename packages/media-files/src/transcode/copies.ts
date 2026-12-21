import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { CopyId, CopyOptions, CopyStatus, MediaInfo } from '@arrhub/contracts';
import { z } from 'zod';
import {
  copyFileName,
  CopyRefusedError,
  estimateCopyBytes,
  planCopy,
  type SubtitleMode,
} from './command.js';
import { createProgressParser } from './progress.js';
import { FfmpegMissingError, spawnFfmpeg, type FfmpegRunner } from './runner.js';

/** The library file a copy is made from. It is only ever read. */
export interface CopySource {
  fileId: string;
  path: string;
  sizeBytes: number;
  modifiedMs: number;
  /** The original's name, which the copy's is made from. */
  fileName: string;
  info: MediaInfo;
}

export interface CopyState {
  id: CopyId;
  fileId: string;
  options: CopyOptions;
  status: CopyStatus;
  progress: number;
  subtitles: SubtitleMode;
  estimatedSizeBytes: number;
  sizeBytes?: number;
  fileName: string;
  /** Why it failed. Safe to show. */
  error?: string;
  createdAt: number;
  readyAt?: number;
}

export interface CopyServiceOptions {
  /** The cache folder, such as `<data>/cache/copies`. Nothing else is written. */
  dir: string;
  /** The ffmpeg program: a name on the PATH, or a full path. */
  command?: string;
  run?: FfmpegRunner;
  /** How many copies convert at once. The rest wait their turn. */
  concurrency?: number;
  /** How long a ready copy is kept. Read at each clean-up, so a changed setting counts. */
  keepMs: () => number;
  /** The most the cache may hold. The oldest ready copies go first. */
  maxBytes: () => number;
  now?: () => number;
  /** Called when a copy changes. Progress comes at most once per `progressIntervalMs`. */
  onChange?: (copy: Readonly<CopyState>) => void;
  progressIntervalMs?: number;
  /** For what went wrong. */
  onError?: (copy: Readonly<CopyState>, error: unknown) => void;
}

// Part of every key, so a change to the command makes new copies instead of finding old ones.
const commandVersion = 1;

/** A copy's id: the same file, unchanged, with the same options, gives the same id. */
export const copyIdOf = (source: CopySource, options: CopyOptions): CopyId =>
  createHash('sha256')
    .update(
      JSON.stringify([
        commandVersion,
        source.fileId,
        source.sizeBytes,
        Math.floor(source.modifiedMs),
        options.height,
        options.audioTrack,
        options.subtitleTrack ?? null,
      ]),
    )
    .digest('hex')
    .slice(0, 32) as CopyId;

const StoredCopySchema = z.object({
  id: z.string().regex(/^[a-f0-9]{32}$/),
  fileId: z.string().min(1),
  options: z.object({
    height: z.union([z.literal(720), z.literal(1080)]),
    audioTrack: z.number().int().min(0),
    subtitleTrack: z.number().int().min(0).optional(),
  }),
  subtitles: z.enum(['none', 'track', 'burned']),
  estimatedSizeBytes: z.number().int().min(0),
  sizeBytes: z.number().int().min(0),
  fileName: z.string().min(1),
  createdAt: z.number(),
  readyAt: z.number(),
});

interface Job {
  state: CopyState;
  source: CopySource;
  args: string[];
  controller: AbortController;
  cancelled: boolean;
  done?: Promise<void>;
}

/**
 * Makes smaller copies with ffmpeg, a few at a time, and keeps them in a cache folder for a
 * while. A copy is written as `<id>.part`, renamed to `<id>.mp4` when ffmpeg ends well, with
 * `<id>.json` beside it, so the cache survives a restart. The original is never written.
 */
export class CopyService {
  readonly #dir: string;
  readonly #command: string;
  readonly #run: FfmpegRunner;
  readonly #concurrency: number;
  readonly #options: CopyServiceOptions;
  readonly #now: () => number;
  readonly #copies = new Map<string, CopyState>();
  readonly #jobs = new Map<string, Job>();
  readonly #queue: Job[] = [];
  readonly #lastReport = new Map<string, number>();
  #running = 0;
  #stopped = false;
  #ready: Promise<void> | undefined;

  constructor(options: CopyServiceOptions) {
    this.#options = options;
    this.#dir = resolve(options.dir);
    this.#command = options.command ?? 'ffmpeg';
    this.#run = options.run ?? spawnFfmpeg;
    this.#concurrency = Math.max(1, options.concurrency ?? 1);
    this.#now = options.now ?? Date.now;
  }

  /**
   * Reads the cache folder once: ready copies come back, and part copies are removed. Called by
   * the other methods, so calling it first only makes it sooner.
   */
  init(): Promise<void> {
    this.#ready ??= this.#load();
    return this.#ready;
  }

  async #load(): Promise<void> {
    // The folder is made with the first copy.
    const names = new Set(
      await readdir(this.#dir).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
        throw error;
      }),
    );
    for (const name of names) {
      const [id, extension] = name.split('.', 2);
      if (extension === 'part') {
        // Left by a server that stopped while converting.
        await rm(join(this.#dir, name), { force: true });
        continue;
      }
      if (extension !== 'json' || id === undefined) continue;
      const stored = await readFile(join(this.#dir, name), 'utf8')
        .then((text) => StoredCopySchema.safeParse(JSON.parse(text)))
        .catch(() => undefined);
      if (stored?.success === true && names.has(`${id}.mp4`) && stored.data.id === id) {
        const { options, ...rest } = stored.data;
        const { height, audioTrack, subtitleTrack } = options;
        this.#copies.set(id, {
          ...rest,
          id: id as CopyId,
          options: { height, audioTrack, ...(subtitleTrack !== undefined && { subtitleTrack }) },
          status: 'ready',
          progress: 1,
        });
      } else {
        await this.#remove(id);
      }
    }
    // An MP4 without its description can't be listed, so it would never be cleaned up.
    for (const name of names) {
      const [id, extension] = name.split('.', 2);
      if (extension === 'mp4' && id !== undefined && !this.#copies.has(id)) {
        await rm(join(this.#dir, name), { force: true });
      }
    }
  }

  /** The guessed size of a copy at each height. */
  estimate = (info: MediaInfo, height: CopyOptions['height']): number =>
    estimateCopyBytes(info, height);

  /**
   * Queues a copy, or returns the one already queued, converting or ready. Throws
   * CopyRefusedError when the options don't fit the file.
   */
  async start(source: CopySource, options: CopyOptions): Promise<CopyState> {
    await this.init();
    await mkdir(this.#dir, { recursive: true });
    // Nothing waits from here on, so two requests for one copy can't both queue it.
    if (this.#stopped) throw new Error('Copies have stopped');
    const id = copyIdOf(source, options);
    const existing = this.#copies.get(id);
    if (existing && existing.status !== 'failed' && existing.status !== 'cancelled') {
      return { ...existing };
    }
    const part = this.#path(id, 'part');
    // Never possible with a cache folder of its own, but the original must not be overwritten.
    if (resolve(part) === resolve(source.path)) throw new Error('A copy would overwrite its file');
    const plan = planCopy({ source: source.path, output: part, info: source.info, options });
    const state: CopyState = {
      id,
      fileId: source.fileId,
      options,
      status: 'queued',
      progress: 0,
      subtitles: plan.subtitles,
      estimatedSizeBytes: estimateCopyBytes(source.info, options.height),
      fileName: copyFileName(source.fileName, options.height),
      createdAt: this.#now(),
    };
    this.#copies.set(id, state);
    const job: Job = {
      state,
      source,
      args: plan.args,
      controller: new AbortController(),
      cancelled: false,
    };
    this.#jobs.set(id, job);
    this.#queue.push(job);
    this.#changed(state);
    this.#pump();
    return { ...state };
  }

  get(id: string): CopyState | undefined {
    return this.#copies.get(id);
  }

  /** A file's copies, newest first. */
  listFor(fileId: string): CopyState[] {
    return [...this.#copies.values()]
      .filter((copy) => copy.fileId === fileId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Where a ready copy is, or undefined. */
  pathOf(id: string): string | undefined {
    return this.#copies.get(id)?.status === 'ready' ? this.#path(id, 'mp4') : undefined;
  }

  /** When a ready copy will be removed. */
  expiresAt(copy: CopyState): number | undefined {
    return copy.readyAt === undefined ? undefined : copy.readyAt + this.#options.keepMs();
  }

  /**
   * Cancels a copy that waits or converts, killing ffmpeg and removing what it wrote, or removes
   * a ready one. Returns false when there is no such copy.
   */
  async cancel(id: string): Promise<boolean> {
    const copy = this.#copies.get(id);
    if (!copy) return false;
    const job = this.#jobs.get(id);
    if (job) {
      job.cancelled = true;
      const waiting = this.#queue.indexOf(job);
      if (waiting >= 0) {
        this.#queue.splice(waiting, 1);
        this.#jobs.delete(id);
        this.#finish(copy, 'cancelled');
      } else {
        job.controller.abort(new Error('The copy was cancelled'));
        await job.done;
      }
    } else {
      await this.#remove(id);
      if (copy.status === 'ready') this.#finish(copy, 'cancelled');
    }
    this.#copies.delete(id);
    return true;
  }

  /**
   * Removes ready copies older than the keep time, then the oldest until the cache fits its
   * limit. Copies being made are left alone, and so is `keep`. Returns the ids removed.
   */
  async cleanup(keep?: string): Promise<string[]> {
    await this.init();
    const removed: string[] = [];
    const ready = [...this.#copies.values()]
      .filter((copy) => copy.status === 'ready')
      .sort((a, b) => (a.readyAt ?? 0) - (b.readyAt ?? 0));
    const oldest = this.#now() - this.#options.keepMs();
    let total = ready.reduce((sum, copy) => sum + (copy.sizeBytes ?? 0), 0);
    for (const copy of ready) {
      const expired = (copy.readyAt ?? 0) <= oldest;
      // A new copy stays, even when it alone is over the limit: it was just asked for.
      if (!expired && (total <= this.#options.maxBytes() || copy.id === keep)) continue;
      total -= copy.sizeBytes ?? 0;
      await this.cancel(copy.id);
      removed.push(copy.id);
    }
    return removed;
  }

  /** Cancels everything, and waits for ffmpeg to stop. */
  async stop(): Promise<void> {
    this.#stopped = true;
    const jobs = [...this.#jobs.keys()];
    await Promise.all(jobs.map((id) => this.cancel(id)));
  }

  #path(id: string, extension: 'part' | 'mp4' | 'json'): string {
    return join(this.#dir, `${id}.${extension}`);
  }

  async #remove(id: string): Promise<void> {
    await Promise.all(
      (['part', 'mp4', 'json'] as const).map((extension) =>
        rm(this.#path(id, extension), { force: true }),
      ),
    );
  }

  #changed(copy: CopyState, progressOnly = false): void {
    if (progressOnly) {
      const last = this.#lastReport.get(copy.id) ?? -Infinity;
      if (this.#now() - last < (this.#options.progressIntervalMs ?? 1000)) return;
    }
    this.#lastReport.set(copy.id, this.#now());
    this.#options.onChange?.({ ...copy });
  }

  #finish(copy: CopyState, status: CopyStatus, error?: string): void {
    copy.status = status;
    if (error === undefined) delete copy.error;
    else copy.error = error;
    this.#lastReport.delete(copy.id);
    this.#changed(copy);
  }

  #pump(): void {
    while (this.#running < this.#concurrency && this.#queue.length > 0) {
      const job = this.#queue.shift();
      if (!job) break;
      this.#running += 1;
      job.done = this.#convert(job).finally(() => {
        this.#running -= 1;
        this.#jobs.delete(job.state.id);
        if (!this.#stopped) this.#pump();
      });
    }
  }

  async #convert(job: Job): Promise<void> {
    const { state, source, args, controller } = job;
    state.status = 'converting';
    this.#changed(state);
    const part = this.#path(state.id, 'part');
    const onOutput = createProgressParser(source.info.durationSeconds, (fraction) => {
      state.progress = fraction;
      this.#changed(state, true);
    });
    try {
      await this.#run(this.#command, args, { onOutput, signal: controller.signal });
      if (job.cancelled) throw new Error('The copy was cancelled');
      const mp4 = this.#path(state.id, 'mp4');
      await rename(part, mp4);
      state.sizeBytes = (await stat(mp4)).size;
      state.readyAt = this.#now();
      state.progress = 1;
      const { id, fileId, options, subtitles, estimatedSizeBytes, fileName, createdAt } = state;
      const stored = { id, fileId, options, subtitles, estimatedSizeBytes, fileName, createdAt };
      await writeFile(
        this.#path(state.id, 'json'),
        JSON.stringify({ ...stored, sizeBytes: state.sizeBytes, readyAt: state.readyAt }),
      );
      this.#finish(state, 'ready');
      await this.cleanup(state.id).catch((error: unknown) => this.#options.onError?.(state, error));
    } catch (error) {
      await this.#remove(state.id).catch(() => undefined);
      if (job.cancelled) {
        this.#finish(state, 'cancelled');
        return;
      }
      this.#options.onError?.(state, error);
      this.#finish(
        state,
        'failed',
        error instanceof FfmpegMissingError
          ? 'ffmpeg is not installed. Install ffmpeg, or set ARRHUB_FFMPEG'
          : error instanceof CopyRefusedError
            ? error.message
            : 'ffmpeg could not convert the file',
      );
    }
  }
}
