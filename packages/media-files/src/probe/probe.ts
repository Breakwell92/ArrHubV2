import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { LanguageCodeSchema, MediaInfoSchema } from '@arrhub/contracts';
import type { LanguageCode, MediaInfo } from '@arrhub/contracts';
import { z } from 'zod';

/** Runs a program with arguments, never through a shell, and gives back what it printed. */
export type ProbeRunner = (
  command: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<string>;

/** ffprobe isn't installed, or not where it was said to be. */
export class ProbeMissingError extends Error {
  override readonly name = 'ProbeMissingError';
}

/** ffprobe ran but couldn't read the file, or took too long. */
export class ProbeFailedError extends Error {
  override readonly name = 'ProbeFailedError';
}

export const runProgram: ProbeRunner = (command, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (!error) {
          resolve(stdout);
          return;
        }
        if ('code' in error && error.code === 'ENOENT') {
          reject(new ProbeMissingError(`${command} was not found`));
        } else if (error.killed) {
          reject(new ProbeFailedError(`${command} took longer than ${String(timeoutMs)} ms`));
        } else {
          reject(new ProbeFailedError(`${command} could not read the file`));
        }
      },
    );
  });

const tags = z.object({ language: z.string().optional(), title: z.string().optional() }).optional();
const StreamSchema = z.object({
  index: z.number().int().min(0),
  codec_type: z.string().optional(),
  codec_name: z.string().optional(),
  profile: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  channels: z.number().optional(),
  disposition: z.record(z.string(), z.number()).optional(),
  tags,
});
const ProbeOutputSchema = z.object({
  streams: z.array(StreamSchema).default([]),
  format: z.object({ format_name: z.string(), duration: z.string().optional() }),
});
type Stream = z.infer<typeof StreamSchema>;

// Undetermined, no speech, several, and the range kept for local use.
const notALanguage = /^(und|zxx|mul|mis|q[a-t][a-z])$/;

/** ffprobe gives ISO 639-2 codes, such as `eng` or `ger`. The app uses the shortest, `en`. */
export const languageFrom = (code: string | undefined): LanguageCode | undefined => {
  if (code === undefined || notALanguage.test(code.toLowerCase())) return undefined;
  try {
    const [canonical] = Intl.getCanonicalLocales(code);
    const parsed = LanguageCodeSchema.safeParse(canonical);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

const containerOf = (formatName: string, path: string): string => {
  const names = formatName.split(',');
  const ext = extname(path).slice(1).toLowerCase();
  if (names.includes('mp4') || names.includes('mov')) return ext === 'mov' ? 'mov' : 'mp4';
  if (names.includes('matroska')) return ext === 'webm' ? 'webm' : 'mkv';
  return names[0] ?? 'unknown';
};

const track = (stream: Stream) => {
  const language = languageFrom(stream.tags?.language);
  const title = stream.tags?.title?.trim();
  return {
    index: stream.index,
    codec: stream.codec_name ?? 'unknown',
    ...(language && { language }),
    ...(title && { title }),
  };
};

const playableContainers = new Set(['mp4', 'mov']);
const playableVideo = new Set(['h264', 'hevc']);
const codecNames: Record<string, string> = {
  ac3: 'AC-3',
  eac3: 'E-AC-3',
  truehd: 'TrueHD',
  dts: 'DTS',
};
const nameOf = (codec: string) => codecNames[codec] ?? codec.toUpperCase();

/**
 * Why a browser can't play the file as it is, or undefined when it can: H.264 or HEVC video and
 * AAC audio in MP4. A browser plays the default audio track, or the first.
 */
const whyNotPlayable = (container: string, video: Stream | undefined, audio: Stream[]) => {
  const reasons: string[] = [];
  if (!playableContainers.has(container)) reasons.push(`${container.toUpperCase()} container`);
  const videoCodec = video?.codec_name ?? 'unknown';
  if (video && !playableVideo.has(videoCodec)) reasons.push(`${nameOf(videoCodec)} video`);
  else if (videoCodec === 'h264' && video?.profile?.includes('10')) reasons.push('10-bit H.264');
  const played = audio.find((stream) => stream.disposition?.default === 1) ?? audio[0];
  const audioCodec = played?.codec_name ?? 'unknown';
  if (played && audioCodec !== 'aac') reasons.push(`${nameOf(audioCodec)} audio`);
  return reasons.length > 0 ? reasons.join(', ') : undefined;
};

/** Turns what `ffprobe -of json -show_format -show_streams` prints into media info. */
export const mediaInfoFrom = (output: string, path: string): MediaInfo => {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    throw new ProbeFailedError('ffprobe printed something that is not JSON');
  }
  const parsed = ProbeOutputSchema.safeParse(json);
  if (!parsed.success) throw new ProbeFailedError('ffprobe printed something unexpected');
  const { streams, format } = parsed.data;
  const ofType = (type: string) => streams.filter((stream) => stream.codec_type === type);
  // A cover picture is a video stream too.
  const video = ofType('video').find((stream) => stream.disposition?.attached_pic !== 1);
  const audio = ofType('audio');
  const container = containerOf(format.format_name, path);
  const duration = Number(format.duration);
  const reason = whyNotPlayable(container, video, audio);
  return MediaInfoSchema.parse({
    container,
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 0,
    ...(video?.codec_name &&
      video.width &&
      video.height && {
        video: { codec: video.codec_name, width: video.width, height: video.height },
      }),
    // ffprobe leaves the channel count out for a few codecs.
    audio: audio.map((stream) => ({ ...track(stream), channels: stream.channels || 2 })),
    subtitles: ofType('subtitle').map(track),
    ...(reason && { notPlayableReason: reason }),
  });
};

export interface ProbeOptions {
  /** The ffprobe program: a name on the PATH, or a full path. */
  command?: string;
  run?: ProbeRunner;
  timeoutMs?: number;
}

/** The arguments for one file. `file:` stops a name such as `concat:a|b` being read as a protocol. */
export const probeArguments = (path: string): string[] => [
  '-v',
  'error',
  '-of',
  'json',
  '-show_format',
  '-show_streams',
  '-i',
  `file:${path}`,
];

/** Reads a file's container and tracks with ffprobe. It changes nothing and converts nothing. */
export const probeFile = async (
  path: string,
  { command = 'ffprobe', run = runProgram, timeoutMs = 15_000 }: ProbeOptions = {},
): Promise<MediaInfo> => mediaInfoFrom(await run(command, probeArguments(path), timeoutMs), path);
