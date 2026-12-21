import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MediaInfo } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CopyRefusedError } from './command.js';
import { copyIdOf, CopyService } from './copies.js';
import type { CopyServiceOptions, CopySource, CopyState } from './copies.js';
import { FfmpegFailedError, FfmpegMissingError } from './runner.js';
import type { FfmpegRunner } from './runner.js';

const info: MediaInfo = {
  container: 'mkv',
  durationSeconds: 100,
  video: { codec: 'hevc', width: 3840, height: 2160 },
  audio: [{ index: 1, codec: 'dts', channels: 6 }],
  subtitles: [{ index: 2, codec: 'subrip' }],
};

interface Call {
  args: readonly string[];
  output: string;
  signal: AbortSignal;
  progress: (seconds: number) => void;
  finish: (content?: string) => void;
  fail: (error: Error) => void;
}

/** Stands in for ffmpeg: it writes a part file at once, and ends when the test says. */
const fakeFfmpeg = () => {
  const calls: Call[] = [];
  const run: FfmpegRunner = (_command, args, { onOutput, signal }) =>
    new Promise((resolve, reject) => {
      const output = (args.at(-1) ?? '').replace(/^file:/, '');
      writeFileSync(output, 'part of a copy');
      signal.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
      calls.push({
        args,
        output,
        signal,
        progress: (seconds) => {
          onOutput(`out_time_us=${String(seconds * 1_000_000)}\nprogress=continue\n`);
        },
        finish: (content = 'a smaller copy') => {
          writeFileSync(output, content);
          resolve();
        },
        fail: reject,
      });
    });
  return { run, calls };
};

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const setUp = async (options: Partial<CopyServiceOptions> = {}) => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-copies-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const media = join(folder, 'media');
  await mkdir(media);
  const path = join(media, 'Heat (1995).mkv');
  await writeFile(path, 'the original film');
  const { mtimeMs } = await stat(path);
  const source: CopySource = {
    fileId: 'file-1',
    path,
    sizeBytes: 17,
    modifiedMs: mtimeMs,
    fileName: 'Heat (1995).mkv',
    info,
  };
  const ffmpeg = fakeFfmpeg();
  const changes: CopyState[] = [];
  let time = 1_000_000;
  const dir = join(folder, 'data', 'cache', 'copies');
  const make = (more: Partial<CopyServiceOptions> = {}) => {
    const service = new CopyService({
      dir,
      run: ffmpeg.run,
      keepMs: () => 7 * 86_400_000,
      maxBytes: () => 1e12,
      now: () => time,
      progressIntervalMs: 0,
      onChange: (copy) => changes.push(copy),
      ...options,
      ...more,
    });
    cleanups.push(() => service.stop());
    return service;
  };
  return {
    service: make(),
    make,
    source,
    ffmpeg,
    changes,
    dir,
    advance: (ms: number) => {
      time += ms;
    },
  };
};

const called = async (ffmpeg: ReturnType<typeof fakeFfmpeg>, count: number) => {
  await vi.waitFor(() => {
    expect(ffmpeg.calls).toHaveLength(count);
  });
  return ffmpeg.calls[count - 1] as Call;
};

const statusOf = (service: CopyService, id: string) => service.get(id)?.status;

describe('CopyService', () => {
  it('converts, reporting progress, and keeps the copy in the cache', async () => {
    const { service, source, ffmpeg, changes, dir } = await setUp();
    const copy = await service.start(source, { height: 720, audioTrack: 1 });
    expect(copy).toMatchObject({
      fileId: 'file-1',
      // It starts at once, as nothing else is converting.
      status: 'converting',
      fileName: 'Heat (1995) (720p).mp4',
      subtitles: 'none',
    });
    expect(copy.estimatedSizeBytes).toBeGreaterThan(0);
    const call = await called(ffmpeg, 1);
    expect(call.output).toBe(join(dir, `${copy.id}.part`));
    expect(call.args).toContain('libx264');
    call.progress(25);
    call.progress(50);
    call.finish();
    await vi.waitFor(() => {
      expect(statusOf(service, copy.id)).toBe('ready');
    });
    expect(changes.map(({ status, progress }) => [status, progress])).toEqual([
      ['queued', 0],
      ['converting', 0],
      ['converting', 0.25],
      ['converting', 0.5],
      ['ready', 1],
    ]);
    const path = service.pathOf(copy.id) ?? '';
    expect(path).toBe(join(dir, `${copy.id}.mp4`));
    expect(await readFile(path, 'utf8')).toBe('a smaller copy');
    expect(service.get(copy.id)?.sizeBytes).toBe(14);
    expect(existsSync(join(dir, `${copy.id}.part`))).toBe(false);
    expect(service.listFor('file-1').map(({ id }) => id)).toEqual([copy.id]);
  });

  it('sends progress at most once per interval', async () => {
    const { make, source, ffmpeg, changes, advance } = await setUp();
    const service = make({ progressIntervalMs: 1000 });
    await service.start(source, { height: 720, audioTrack: 1 });
    const call = await called(ffmpeg, 1);
    call.progress(10);
    call.progress(20);
    advance(1000);
    call.progress(30);
    expect(changes.map(({ progress }) => progress)).toEqual([0, 0, 0.3]);
  });

  it('never changes the original', async () => {
    const { service, source, ffmpeg } = await setUp();
    const before = await readFile(source.path);
    const { mtimeMs } = await stat(source.path);
    const copy = await service.start(source, { height: 1080, audioTrack: 1, subtitleTrack: 2 });
    const call = await called(ffmpeg, 1);
    expect(call.args.filter((arg) => arg.includes(source.path))).toEqual([`file:${source.path}`]);
    expect(call.output).not.toBe(source.path);
    call.finish();
    await vi.waitFor(() => {
      expect(statusOf(service, copy.id)).toBe('ready');
    });
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    expect(hash(await readFile(source.path))).toBe(hash(before));
    expect((await stat(source.path)).mtimeMs).toBe(mtimeMs);
    expect(await readdir(join(source.path, '..'))).toEqual(['Heat (1995).mkv']);
  });

  it('converts no more than the limit at once, and the rest wait their turn', async () => {
    const { make, source, ffmpeg } = await setUp();
    const service = make({ concurrency: 2 });
    // One after another, so the queue's order is known.
    const copies = [
      await service.start(source, { height: 720, audioTrack: 1 }),
      await service.start(source, { height: 1080, audioTrack: 1 }),
      await service.start(source, { height: 720, audioTrack: 1, subtitleTrack: 2 }),
    ];
    await called(ffmpeg, 2);
    expect(copies.map(({ id }) => statusOf(service, id))).toEqual([
      'converting',
      'converting',
      'queued',
    ]);
    ffmpeg.calls[0]?.finish();
    const third = await called(ffmpeg, 3);
    expect(third.args).toContain('mov_text');
    expect(copies.map(({ id }) => statusOf(service, id))).toEqual([
      'ready',
      'converting',
      'converting',
    ]);
  });

  it('cancels a conversion: ffmpeg is killed and the part file removed', async () => {
    const { service, source, ffmpeg, changes, dir } = await setUp();
    const copy = await service.start(source, { height: 720, audioTrack: 1 });
    const call = await called(ffmpeg, 1);
    expect(existsSync(call.output)).toBe(true);
    expect(await service.cancel(copy.id)).toBe(true);
    expect(call.signal.aborted).toBe(true);
    expect(existsSync(call.output)).toBe(false);
    expect(await readdir(dir)).toEqual([]);
    expect(changes.at(-1)).toMatchObject({ id: copy.id, status: 'cancelled' });
    expect(service.get(copy.id)).toBeUndefined();
    expect(await service.cancel(copy.id)).toBe(false);
  });

  it('cancels a copy that is still waiting without running ffmpeg', async () => {
    const { service, source, ffmpeg } = await setUp();
    await service.start(source, { height: 720, audioTrack: 1 });
    const waiting = await service.start(source, { height: 1080, audioTrack: 1 });
    await called(ffmpeg, 1);
    await service.cancel(waiting.id);
    ffmpeg.calls[0]?.finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ffmpeg.calls).toHaveLength(1);
  });

  it('finds the copy it already has, even after a restart', async () => {
    const { service, make, source, ffmpeg } = await setUp();
    const options = { height: 720 as const, audioTrack: 1 };
    const [copy, same] = await Promise.all([
      service.start(source, options),
      service.start(source, options),
    ]);
    expect(same.id).toBe(copy.id);
    (await called(ffmpeg, 1)).finish();
    await vi.waitFor(() => {
      expect(statusOf(service, copy.id)).toBe('ready');
    });
    expect(await service.start(source, options)).toMatchObject({ id: copy.id, status: 'ready' });

    const restarted = make();
    await restarted.init();
    expect(restarted.get(copy.id)).toMatchObject({
      status: 'ready',
      options,
      fileName: 'Heat (1995) (720p).mp4',
      sizeBytes: 14,
    });
    expect(await restarted.start(source, options)).toMatchObject({ status: 'ready' });
    expect(ffmpeg.calls).toHaveLength(1);
  });

  it('makes a new copy when the original changes', async () => {
    const { source } = await setUp();
    const options = { height: 720 as const, audioTrack: 1 };
    const id = copyIdOf(source, options);
    expect(copyIdOf({ ...source, modifiedMs: source.modifiedMs + 1000 }, options)).not.toBe(id);
    expect(copyIdOf({ ...source, sizeBytes: 18 }, options)).not.toBe(id);
    expect(copyIdOf(source, { ...options, subtitleTrack: 2 })).not.toBe(id);
    expect(copyIdOf(source, { ...options })).toBe(id);
  });

  it('removes copies once they are older than the keep time', async () => {
    const { service, source, ffmpeg, advance, dir } = await setUp();
    const copy = await service.start(source, { height: 720, audioTrack: 1 });
    (await called(ffmpeg, 1)).finish();
    await vi.waitFor(() => {
      expect(statusOf(service, copy.id)).toBe('ready');
    });
    expect(service.expiresAt(service.get(copy.id) as CopyState)).toBe(1_000_000 + 7 * 86_400_000);
    advance(7 * 86_400_000 - 1);
    expect(await service.cleanup()).toEqual([]);
    advance(1);
    expect(await service.cleanup()).toEqual([copy.id]);
    expect(service.get(copy.id)).toBeUndefined();
    expect(await readdir(dir)).toEqual([]);
  });

  it('removes the oldest copies when the cache is over its limit', async () => {
    const { make, source, ffmpeg, advance } = await setUp();
    let maxBytes = 1e12;
    const service = make({ maxBytes: () => maxBytes });
    const first = await service.start(source, { height: 720, audioTrack: 1 });
    (await called(ffmpeg, 1)).finish('1234567890');
    await vi.waitFor(() => {
      expect(statusOf(service, first.id)).toBe('ready');
    });
    advance(1000);
    maxBytes = 15;
    const second = await service.start(source, { height: 1080, audioTrack: 1 });
    (await called(ffmpeg, 2)).finish('1234567890');
    await vi.waitFor(() => {
      expect(statusOf(service, second.id)).toBe('ready');
    });
    // The new copy stays even when it alone is over the limit.
    maxBytes = 5;
    await service.cleanup(second.id);
    expect(service.get(first.id)).toBeUndefined();
    expect(service.get(second.id)?.status).toBe('ready');
  });

  it('clears what a stopped server left behind', async () => {
    const { make, dir } = await setUp();
    await mkdir(dir, { recursive: true });
    const id = 'a'.repeat(32);
    await writeFile(join(dir, `${id}.part`), 'half');
    await writeFile(join(dir, `${'b'.repeat(32)}.mp4`), 'no description');
    await writeFile(join(dir, `${'c'.repeat(32)}.json`), '{"broken":');
    const service = make();
    await service.init();
    expect(await readdir(dir)).toEqual([]);
  });

  it('says why a conversion failed, and removes the part file', async () => {
    const { service, source, ffmpeg, dir } = await setUp();
    const failed = await service.start(source, { height: 720, audioTrack: 1 });
    (await called(ffmpeg, 1)).fail(new FfmpegFailedError('/media/Heat.mkv: Invalid data'));
    await vi.waitFor(() => {
      expect(service.get(failed.id)).toMatchObject({
        status: 'failed',
        error: 'ffmpeg could not convert the file',
      });
    });
    expect(await readdir(dir)).toEqual([]);

    const missing = await service.start(source, { height: 1080, audioTrack: 1 });
    (await called(ffmpeg, 2)).fail(new FfmpegMissingError('ffmpeg was not found'));
    await vi.waitFor(() => {
      expect(service.get(missing.id)?.error).toBe(
        'ffmpeg is not installed. Install ffmpeg, or set ARRHUB_FFMPEG',
      );
    });

    // A failed copy can be asked for again.
    expect(await service.start(source, { height: 720, audioTrack: 1 })).toMatchObject({
      id: failed.id,
      status: 'converting',
    });
  });

  it('refuses options that do not fit the file, before queueing', async () => {
    const { service, source, ffmpeg } = await setUp();
    await expect(service.start(source, { height: 720, audioTrack: 7 })).rejects.toThrow(
      CopyRefusedError,
    );
    expect(service.listFor('file-1')).toEqual([]);
    expect(ffmpeg.calls).toEqual([]);
  });

  it('kills every conversion when it stops', async () => {
    const { service, source, ffmpeg, dir } = await setUp();
    await service.start(source, { height: 720, audioTrack: 1 });
    await service.start(source, { height: 1080, audioTrack: 1 });
    const call = await called(ffmpeg, 1);
    await service.stop();
    expect(call.signal.aborted).toBe(true);
    expect(ffmpeg.calls).toHaveLength(1);
    expect(await readdir(dir)).toEqual([]);
  });
});
