import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { probeFile } from '../probe/probe.js';
import { CopyService } from './copies.js';
import { FfmpegFailedError, FfmpegMissingError, spawnFfmpeg } from './runner.js';

const never = new AbortController().signal;

describe('spawnFfmpeg', () => {
  it('says when ffmpeg is not installed', async () => {
    await expect(
      spawnFfmpeg('arrhub-no-such-ffmpeg', ['-version'], {
        onOutput: () => undefined,
        signal: never,
      }),
    ).rejects.toThrow(FfmpegMissingError);
  });

  it('never starts once aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await expect(
      spawnFfmpeg('arrhub-no-such-ffmpeg', [], {
        onOutput: () => undefined,
        signal: controller.signal,
      }),
    ).rejects.toThrow('cancelled');
  });

  // Node itself stands in for a program that prints and then fails.
  it('passes on what it prints, and fails with its last error line', async () => {
    const printed: string[] = [];
    const script =
      "process.stdout.write('progress=end\\n'); console.error('one\\ntwo'); process.exit(3)";
    await expect(
      spawnFfmpeg(process.execPath, ['-e', script], {
        onOutput: (text) => printed.push(text),
        signal: never,
      }),
    ).rejects.toThrow(new FfmpegFailedError('two'));
    expect(printed.join('')).toBe('progress=end\n');
  });

  it('kills the program when aborted', async () => {
    const controller = new AbortController();
    const running = spawnFfmpeg(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      onOutput: () => undefined,
      signal: controller.signal,
    });
    controller.abort(new Error('cancelled'));
    await expect(running).rejects.toThrow('cancelled');
  });
});

const installed = (program: string) => {
  try {
    execFileSync(program, ['-version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
};

// Runs only where ffmpeg and ffprobe are installed.
describe.runIf(installed('ffprobe') && installed('ffmpeg'))('a real conversion', () => {
  it('makes a phone copy of a tiny clip, keeping the chosen tracks', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'arrhub-copy-'));
    try {
      const subtitles = join(folder, 'subtitles.srt');
      await writeFile(subtitles, '1\n00:00:00,000 --> 00:00:01,500\nHello\n');
      const source = join(folder, 'clip ünicode.mkv');
      const lavfi = ['-f', 'lavfi', '-i'];
      execFileSync(
        'ffmpeg',
        [
          ...['-v', 'error', ...lavfi, 'testsrc=duration=2:size=320x240:rate=10'],
          ...[...lavfi, 'sine=duration=2', ...lavfi, 'sine=duration=2:frequency=880'],
          ...['-i', subtitles, '-map', '0', '-map', '1', '-map', '2', '-map', '3'],
          ...['-c:v', 'mpeg4', '-c:a', 'aac', '-c:s', 'srt'],
          ...['-metadata:s:a:1', 'language=ger', '-metadata:s:s:0', 'language=eng', source],
        ],
        { windowsHide: true },
      );
      const hash = async () =>
        createHash('sha256')
          .update(await readFile(source))
          .digest('hex');
      const before = await hash();
      const { size, mtimeMs } = await stat(source);
      const info = await probeFile(source);
      const progress: number[] = [];
      const service = new CopyService({
        dir: join(folder, 'cache', 'copies'),
        keepMs: () => 86_400_000,
        maxBytes: () => 1e9,
        progressIntervalMs: 0,
        onChange: (copy) => progress.push(copy.progress),
      });
      try {
        const copy = await service.start(
          {
            fileId: 'clip',
            path: source,
            sizeBytes: size,
            modifiedMs: mtimeMs,
            fileName: 'clip.mkv',
            info,
          },
          { height: 720, audioTrack: 2, subtitleTrack: 3 },
        );
        await vi.waitFor(
          () => {
            expect(['ready', 'failed']).toContain(service.get(copy.id)?.status);
          },
          { timeout: 30_000 },
        );
        expect(service.get(copy.id)).toMatchObject({ status: 'ready', progress: 1 });
        expect(progress.at(-1)).toBe(1);
        const made = await probeFile(service.pathOf(copy.id) ?? '');
        expect(made).toMatchObject({
          container: 'mp4',
          video: { codec: 'h264', width: 320, height: 240 },
          audio: [{ codec: 'aac', channels: 2, language: 'de' }],
          subtitles: [{ codec: 'mov_text', language: 'en' }],
        });
        expect(made.durationSeconds).toBeGreaterThan(1.5);
        expect(await hash()).toBe(before);
      } finally {
        await service.stop();
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }, 60_000);
});
