import { readdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProbeMissingError } from '@arrhub/media-files';
import type { ProbeRunner } from '@arrhub/media-files';
import { afterEach, describe, expect, it } from 'vitest';
import { ffmpegSampler, sampleArguments, sampleStart } from './sample.js';

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});
const tempDir = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-sampler-test-'));
  folders.push(folder);
  return folder;
};

describe('sampleStart', () => {
  it('starts a quarter of the way in', () => {
    expect(sampleStart(1440)).toBe(360);
  });

  it('leaves room for the whole sample', () => {
    expect(sampleStart(35)).toBe(5);
  });

  it('starts at the beginning of a short or unknown file', () => {
    expect(sampleStart(20)).toBe(0);
    expect(sampleStart(0)).toBe(0);
    expect(sampleStart(Number.NaN)).toBe(0);
  });
});

describe('sampleArguments', () => {
  it('takes one audio stream as mono 16 kHz WAV, and reads names as files', () => {
    const args = sampleArguments(
      { path: 'concat:a|b.mkv', streamIndex: 2, startSeconds: 360, seconds: 30 },
      '/tmp/out.wav',
    );
    expect(args).toEqual([
      '-nostdin',
      '-v',
      'error',
      '-ss',
      '360',
      '-i',
      'file:concat:a|b.mkv',
      '-map',
      '0:2',
      '-t',
      '30',
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      '-y',
      'file:/tmp/out.wav',
    ]);
  });
});

describe('ffmpegSampler', () => {
  it('runs ffmpeg, reads the sample and deletes it', async () => {
    const dir = await tempDir();
    const calls: { command: string; args: readonly string[] }[] = [];
    const run: ProbeRunner = async (command, args) => {
      calls.push({ command, args });
      const output = String(args.at(-1)).slice('file:'.length);
      await writeFile(output, Buffer.from('RIFF'));
      return '';
    };
    const sampler = ffmpegSampler({ command: '/opt/ffmpeg', run, tempDir: dir });
    const sample = await sampler({
      path: '/d/a.mkv',
      streamIndex: 1,
      startSeconds: 0,
      seconds: 30,
    });
    expect(sample).toEqual({
      bytes: new Uint8Array(Buffer.from('RIFF')),
      fileName: 'sample.wav',
      mimeType: 'audio/wav',
    });
    expect(calls[0]?.command).toBe('/opt/ffmpeg');
    expect(await readdir(dir)).toEqual([]);
  });

  it('cleans up when ffmpeg is missing', async () => {
    const dir = await tempDir();
    const run: ProbeRunner = () => Promise.reject(new ProbeMissingError('ffmpeg was not found'));
    const sampler = ffmpegSampler({ run, tempDir: dir });
    await expect(
      sampler({ path: '/d/a.mkv', streamIndex: 1, startSeconds: 0, seconds: 30 }),
    ).rejects.toBeInstanceOf(ProbeMissingError);
    expect(await readdir(dir)).toEqual([]);
  });
});
