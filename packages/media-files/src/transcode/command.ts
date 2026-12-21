import type { CopyHeight, CopyOptions, MediaInfo } from '@arrhub/contracts';

/** The copy can't be made as asked. The message is safe to show, and never holds a path. */
export class CopyRefusedError extends Error {
  override readonly name = 'CopyRefusedError';
}

// Subtitles that are text, which MP4 carries as mov_text.
const textSubtitles = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
  'tx3g',
]);
// Subtitles that are pictures. MP4 has no place for them, so they are burned into the picture.
const pictureSubtitles = new Set([
  'hdmv_pgs_subtitle',
  'pgssub',
  'dvd_subtitle',
  'dvdsub',
  'dvb_subtitle',
  'dvbsub',
  'xsub',
]);

/** The box a copy's picture must fit in, landscape. A wide film comes out shorter. */
const boxes: Record<CopyHeight, { width: number; height: number }> = {
  720: { width: 1280, height: 720 },
  1080: { width: 1920, height: 1080 },
};

// H.264 in 4:2:0 needs even sizes.
const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);

/** The copy's picture size: the source's, shrunk to fit the box and never grown. */
export const copySize = (
  video: { width: number; height: number },
  height: CopyHeight,
): { width: number; height: number } => {
  const box = boxes[height];
  const scale = Math.min(1, box.width / video.width, box.height / video.height);
  return { width: even(video.width * scale), height: even(video.height * scale) };
};

export type SubtitleMode = 'none' | 'track' | 'burned';

export interface CopyPlan {
  args: string[];
  subtitles: SubtitleMode;
  width: number;
  height: number;
}

const subtitleModeOf = (info: MediaInfo, index: number | undefined): SubtitleMode => {
  if (index === undefined) return 'none';
  const track = info.subtitles.find((subtitle) => subtitle.index === index);
  if (!track) throw new CopyRefusedError(`The file has no subtitle track ${String(index)}`);
  if (textSubtitles.has(track.codec)) return 'track';
  if (pictureSubtitles.has(track.codec)) return 'burned';
  throw new CopyRefusedError(
    `${track.codec} subtitles can't go into a phone copy. Choose other subtitles, or none`,
  );
};

/**
 * The ffmpeg arguments for a copy that plays on any phone: H.264 and stereo AAC in an MP4 that
 * can start playing before it has all arrived. `file:` stops a name such as `concat:a|b` being
 * read as a protocol. The source is only read: the one output is `output`.
 */
export const planCopy = ({
  source,
  output,
  info,
  options,
}: {
  source: string;
  output: string;
  info: MediaInfo;
  options: CopyOptions;
}): CopyPlan => {
  if (!info.video) throw new CopyRefusedError('The file has no picture to convert');
  if (!info.audio.some((track) => track.index === options.audioTrack)) {
    throw new CopyRefusedError(`The file has no audio track ${String(options.audioTrack)}`);
  }
  const subtitles = subtitleModeOf(info, options.subtitleTrack);
  const size = copySize(info.video, options.height);
  const scaled = size.width !== info.video.width || size.height !== info.video.height;
  const scale = `scale=${String(size.width)}:${String(size.height)}`;
  const subtitle = `0:${String(options.subtitleTrack)}`;

  // `V` is the main picture, not a cover image. Picture subtitles are laid over it at full size,
  // where they line up, before it is scaled.
  const video =
    subtitles === 'burned'
      ? [
          '-filter_complex',
          `[0:V:0][${subtitle}]overlay${scaled ? `,${scale}` : ''}[video]`,
          '-map',
          '[video]',
        ]
      : ['-map', '0:V:0', ...(scaled ? ['-vf', scale] : [])];

  return {
    subtitles,
    ...size,
    args: [
      '-hide_banner',
      '-nostdin',
      '-nostats',
      '-v',
      'error',
      '-progress',
      'pipe:1',
      '-y',
      '-i',
      `file:${source}`,
      ...video,
      '-map',
      `0:${String(options.audioTrack)}`,
      ...(subtitles === 'track' ? ['-map', subtitle] : []),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      // 8-bit 4:2:0, which every phone decodes. A 10-bit source would otherwise stay 10-bit.
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ac',
      '2',
      ...(subtitles === 'track' ? ['-c:s', 'mov_text'] : []),
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
      `file:${output}`,
    ],
  };
};

// What crf 23 at veryfast tends to give for films, in bits a second. Grain and action take more.
const videoBitsPerSecond: Record<CopyHeight, number> = { 720: 2_500_000, 1080: 5_000_000 };
const audioBitsPerSecond = 160_000;
// The MP4's own index and headers.
const containerOverhead = 1.02;

/**
 * An estimate of a copy's size, from the running time and a typical bitrate for its picture
 * size. The real size depends on the picture, so this is only a guide.
 */
export const estimateCopyBytes = (info: MediaInfo, height: CopyHeight): number => {
  const box = boxes[height];
  const size = info.video ? copySize(info.video, height) : box;
  const pixels = Math.min(1, (size.width * size.height) / (box.width * box.height));
  const bits = info.durationSeconds * (videoBitsPerSecond[height] * pixels + audioBitsPerSecond);
  return Math.round((bits / 8) * containerOverhead);
};

/** The copy's name: the original's, with the size, as an MP4. */
export const copyFileName = (fileName: string, height: CopyHeight): string => {
  const base = fileName.replace(/\.[^.]{1,5}$/, '');
  return `${base} (${String(height)}p).mp4`;
};
