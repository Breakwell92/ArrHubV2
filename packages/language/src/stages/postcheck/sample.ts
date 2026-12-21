import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CallOptions } from '@arrhub/contracts';
import { runProgram } from '@arrhub/media-files';
import type { ProbeRunner } from '@arrhub/media-files';
import type { AudioSample } from './speech.js';

/** The length of the sample the speech model hears. */
export const sampleSeconds = 30;

export interface SampleRequest {
  path: string;
  /** The audio stream's index in the file, as ffprobe gives it. */
  streamIndex: number;
  startSeconds: number;
  seconds: number;
}

/** Cuts a short audio sample out of a file. */
export type AudioSampler = (request: SampleRequest, options?: CallOptions) => Promise<AudioSample>;

/**
 * Where the sample starts: a quarter of the way in, past the opening song and the cold open, where
 * people talk. A short file starts at the beginning.
 */
export function sampleStart(durationSeconds: number, seconds = sampleSeconds): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= seconds) return 0;
  return Math.floor(Math.min(durationSeconds * 0.25, durationSeconds - seconds));
}

/**
 * The ffmpeg arguments for one sample: the one audio stream, mono 16 kHz WAV, the shape Whisper
 * listens to. `file:` stops a name such as `concat:a|b` being read as a protocol.
 */
export const sampleArguments = (request: SampleRequest, output: string): string[] => [
  '-nostdin',
  '-v',
  'error',
  '-ss',
  String(request.startSeconds),
  '-i',
  `file:${request.path}`,
  '-map',
  `0:${String(request.streamIndex)}`,
  '-t',
  String(request.seconds),
  '-vn',
  '-ac',
  '1',
  '-ar',
  '16000',
  '-c:a',
  'pcm_s16le',
  '-y',
  `file:${output}`,
];

export interface FfmpegSamplerOptions {
  /** The ffmpeg program: a name on the PATH, or a full path. */
  command?: string;
  run?: ProbeRunner;
  timeoutMs?: number;
  /** Where the sample is written for a moment. The system's temporary folder by default. */
  tempDir?: string;
}

/**
 * Cuts samples with ffmpeg into a temporary folder, reads them and deletes them. It never changes
 * the file. A missing ffmpeg rejects with `ProbeMissingError`.
 */
export function ffmpegSampler({
  command = 'ffmpeg',
  run = runProgram,
  timeoutMs = 60_000,
  tempDir = tmpdir(),
}: FfmpegSamplerOptions = {}): AudioSampler {
  return async (request, options) => {
    options?.signal?.throwIfAborted();
    const folder = await mkdtemp(join(tempDir, 'arrhub-sample-'));
    try {
      const output = join(folder, 'sample.wav');
      await run(command, sampleArguments(request, output), timeoutMs);
      const bytes = new Uint8Array(await readFile(output));
      return { bytes, fileName: 'sample.wav', mimeType: 'audio/wav' };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };
}
