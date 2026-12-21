import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

/** The tracks of a test video, by ISO 639-2 language tag, as ffprobe reads them back. */
export interface VideoTracks {
  /** One audio track for each, in order. English alone by default. */
  audio?: readonly string[];
  /** One subtitle track for each, in order. None by default. */
  subtitles?: readonly string[];
}

const seconds = 3;

/** The subtitles every subtitle track carries. */
export const subtitleText = `1
00:00:00,000 --> 00:00:02,500
A test line.
`;

/** A key that two videos with the same tracks share, so each is made once. */
export const videoKey = ({ audio = ['eng'], subtitles = [] }: VideoTracks = {}): string =>
  `audio-${audio.join('+')}_subs-${subtitles.join('+') || 'none'}`;

/**
 * ffmpeg's arguments for a video with these tracks: H.264 in Matroska, an AAC tone of its own pitch
 * for each audio language, and the same SRT file for each subtitle language.
 */
export function videoArguments(path: string, tracks: VideoTracks, subtitlePath: string): string[] {
  const { audio = ['eng'], subtitles = [] } = tracks;
  if (audio.length === 0) throw new Error('A test video needs at least one audio track');
  const inputs = [
    ...['-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=24:duration=${String(seconds)}`],
    ...audio.flatMap((_, index) => [
      ...['-f', 'lavfi', '-i'],
      `sine=frequency=${String(440 + 110 * index)}:duration=${String(seconds)}`,
    ]),
    ...subtitles.flatMap(() => ['-i', subtitlePath]),
  ];
  const subtitleInput = (index: number) => 1 + audio.length + index;
  const maps = [
    ...['-map', '0:v'],
    ...audio.flatMap((_, index) => ['-map', `${String(1 + index)}:a`]),
    ...subtitles.flatMap((_, index) => ['-map', `${String(subtitleInput(index))}:s`]),
  ];
  const languages = [
    ...audio.flatMap((language, index) => [
      `-metadata:s:a:${String(index)}`,
      `language=${language}`,
    ]),
    ...subtitles.flatMap((language, index) => [
      `-metadata:s:s:${String(index)}`,
      `language=${language}`,
    ]),
  ];
  return [
    ...['-hide_banner', '-loglevel', 'error', '-y'],
    ...inputs,
    ...maps,
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...['-c:a', 'aac', '-b:a', '64k'],
    ...(subtitles.length > 0 ? ['-c:s', 'srt'] : []),
    ...languages,
    path,
  ];
}

/**
 * Writes a real three-second video, with English audio unless `tracks` says otherwise, so ffprobe
 * and the player have something true to read. It needs ffmpeg on the PATH, or ARRHUB_FFMPEG.
 */
export function makeVideo(path: string, tracks: VideoTracks = {}): void {
  const command = process.env.ARRHUB_FFMPEG ?? 'ffmpeg';
  const subtitlePath = `${path}.srt`;
  if (tracks.subtitles?.length) writeFileSync(subtitlePath, subtitleText);
  const result = spawnSync(command, videoArguments(path, tracks, subtitlePath), {
    encoding: 'utf8',
  });
  if (result.error)
    throw new Error(`${command} could not run. Install ffmpeg: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr}`);
}
