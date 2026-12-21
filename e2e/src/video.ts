import { spawnSync } from 'node:child_process';

/**
 * Writes a real three-second video with English audio: H.264 and AAC in Matroska, so ffprobe and
 * the player have something true to read. It needs ffmpeg on the PATH, or ARRHUB_FFMPEG.
 */
export function makeVideo(path: string): void {
  const command = process.env.ARRHUB_FFMPEG ?? 'ffmpeg';
  const result = spawnSync(
    command,
    [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=3'],
      ...['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3'],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
      ...['-c:a', 'aac', '-b:a', '64k', '-metadata:s:a:0', 'language=eng'],
      path,
    ],
    { encoding: 'utf8' },
  );
  if (result.error)
    throw new Error(`${command} could not run. Install ffmpeg: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr}`);
}
