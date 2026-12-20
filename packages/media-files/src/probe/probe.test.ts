import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProbeRunner } from './probe.js';
import {
  languageFrom,
  ProbeFailedError,
  ProbeMissingError,
  probeFile,
  runProgram,
} from './probe.js';

const stream = (index: number, codec_type: string, codec_name: string, more: object = {}) => ({
  index,
  codec_type,
  codec_name,
  ...more,
});

const mkv = {
  format: { format_name: 'matroska,webm', duration: '5400.250000' },
  streams: [
    stream(0, 'video', 'hevc', { width: 1920, height: 1080, profile: 'Main 10' }),
    stream(1, 'audio', 'dts', { channels: 6, tags: { language: 'ger', title: 'Deutsch DTS' } }),
    stream(2, 'audio', 'aac', { channels: 2, tags: { language: 'jpn' } }),
    stream(3, 'subtitle', 'subrip', { tags: { language: 'eng', title: 'Full' } }),
    stream(4, 'subtitle', 'hdmv_pgs_subtitle', { tags: { language: 'und' } }),
    stream(5, 'video', 'mjpeg', { width: 600, height: 900, disposition: { attached_pic: 1 } }),
  ],
};

const mp4 = {
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '60.0' },
  streams: [
    stream(0, 'video', 'h264', { width: 1280, height: 720, profile: 'High' }),
    stream(1, 'audio', 'ac3', { channels: 6, tags: { language: 'eng' } }),
    stream(2, 'audio', 'aac', { channels: 2, disposition: { default: 1 } }),
  ],
};

const fake = (output: object) => {
  const calls: { command: string; args: readonly string[] }[] = [];
  const run: ProbeRunner = (command, args) => {
    calls.push({ command, args });
    return Promise.resolve(JSON.stringify(output));
  };
  return { run, calls };
};

describe('probeFile', () => {
  it('reads tracks, languages and why a browser cannot play the file', async () => {
    const { run, calls } = fake(mkv);
    const info = await probeFile('/media/Film.mkv', { run, command: '/opt/ffprobe' });
    expect(calls).toEqual([
      {
        command: '/opt/ffprobe',
        args: [
          '-v',
          'error',
          '-of',
          'json',
          '-show_format',
          '-show_streams',
          '-i',
          'file:/media/Film.mkv',
        ],
      },
    ]);
    expect(info).toEqual({
      container: 'mkv',
      durationSeconds: 5400.25,
      video: { codec: 'hevc', width: 1920, height: 1080 },
      audio: [
        { index: 1, codec: 'dts', channels: 6, language: 'de', title: 'Deutsch DTS' },
        { index: 2, codec: 'aac', channels: 2, language: 'ja' },
      ],
      subtitles: [
        { index: 3, codec: 'subrip', language: 'en', title: 'Full' },
        { index: 4, codec: 'hdmv_pgs_subtitle' },
      ],
      notPlayableReason: 'MKV container, DTS audio',
    });
  });

  it('plays H.264 with AAC in MP4, going by the default audio track', async () => {
    const info = await probeFile('/media/Film.mp4', fake(mp4));
    expect(info.container).toBe('mp4');
    expect(info.notPlayableReason).toBeUndefined();
    const noDefault = {
      ...mp4,
      streams: [...mp4.streams.slice(0, 2), stream(2, 'audio', 'aac', { channels: 2 })],
    };
    expect((await probeFile('/media/Film.mp4', fake(noDefault))).notPlayableReason).toBe(
      'AC-3 audio',
    );
  });

  it('names 10-bit H.264 and other video codecs', async () => {
    const tenBit = {
      ...mp4,
      streams: [stream(0, 'video', 'h264', { width: 2, height: 2, profile: 'High 10' })],
    };
    expect((await probeFile('/a.mp4', fake(tenBit))).notPlayableReason).toBe('10-bit H.264');
    const av1 = { ...mp4, streams: [stream(0, 'video', 'av1', { width: 2, height: 2 })] };
    expect(await probeFile('/a.mov', fake(av1))).toMatchObject({
      container: 'mov',
      notPlayableReason: 'AV1 video',
    });
  });

  it('fails clearly on output it does not understand', async () => {
    const run: ProbeRunner = () => Promise.resolve('not json');
    await expect(probeFile('/a.mp4', { run })).rejects.toThrow(ProbeFailedError);
    await expect(probeFile('/a.mp4', fake({ streams: 'no' }))).rejects.toThrow(ProbeFailedError);
  });
});

// Starting Node can take seconds when every test runs at once.
describe('runProgram', { timeout: 60_000 }, () => {
  it('says when the program is not installed', async () => {
    await expect(runProgram('arrhub-no-such-ffprobe', ['-version'], 5000)).rejects.toThrow(
      ProbeMissingError,
    );
  });

  it('stops a program that takes too long, and one that fails', async () => {
    const slow = runProgram(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], 200);
    await expect(slow).rejects.toThrow(/took longer/);
    const failing = runProgram(process.execPath, ['-e', 'process.exit(1)'], 30_000);
    await expect(failing).rejects.toThrow(ProbeFailedError);
  });

  it('passes arguments as they are, without a shell', async () => {
    const odd = 'a "b" $(c) & d; e | f';
    const printed = await runProgram(
      process.execPath,
      ['-e', 'process.stdout.write(process.argv[1])', odd],
      30_000,
    );
    expect(printed).toBe(odd);
  });
});

describe('languageFrom', () => {
  it('turns ISO 639-2 codes into the shortest tag', () => {
    expect(['eng', 'fre', 'ger', 'jpn', 'pt-BR'].map(languageFrom)).toEqual([
      'en',
      'fr',
      'de',
      'ja',
      'pt-BR',
    ]);
    expect(['und', 'zxx', 'mul', 'qaa', '!!', undefined].map(languageFrom)).toEqual(
      Array(6).fill(undefined),
    );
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
describe.runIf(installed('ffprobe') && installed('ffmpeg'))('the real ffprobe', () => {
  it('reads a file ffmpeg made', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'arrhub-probe-'));
    try {
      const path = join(folder, 'clip ünicode.mp4');
      const lavfi = ['-f', 'lavfi', '-i'];
      execFileSync(
        'ffmpeg',
        [
          ...['-v', 'error', ...lavfi, 'testsrc=duration=1:size=64x48:rate=5'],
          ...[...lavfi, 'sine=duration=1', '-c:v', 'mpeg4', '-c:a', 'aac'],
          ...['-metadata:s:a:0', 'language=eng', path],
        ],
        { windowsHide: true },
      );
      const info = await probeFile(path);
      expect(info).toMatchObject({
        container: 'mp4',
        video: { codec: 'mpeg4', width: 64, height: 48 },
        audio: [{ codec: 'aac', language: 'en' }],
        notPlayableReason: 'MPEG4 video',
      });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }, 30_000);
});
