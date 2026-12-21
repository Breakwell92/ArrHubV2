// The kinds of quality follow Lidarr's (src/NzbDrone.Core/Qualities/Quality.cs), grouped more
// coarsely. Copyright the Lidarr contributors, GPL-3.0.
import type { AudioFormat, ParsedMusic } from '@arrhub/contracts';

export interface MusicQuality {
  name: string;
  format: AudioFormat;
  lossless: boolean;
  /** Worst first. Qualities in the same group share an order, as in Radarr. */
  order: number;
}

// Worst to best. A format without a known bitrate sits with its usual one.
const groups: (readonly [name: string, format: AudioFormat])[][] = [
  [
    ['MP3-128', 'mp3'],
    ['AAC-128', 'aac'],
    ['WMA', 'wma'],
  ],
  [
    ['MP3-192', 'mp3'],
    ['MP3', 'mp3'],
    ['AAC-192', 'aac'],
    ['AAC', 'aac'],
  ],
  [
    ['MP3-V2', 'mp3'],
    ['Vorbis', 'vorbis'],
    ['Opus', 'opus'],
  ],
  [
    ['MP3-256', 'mp3'],
    ['AAC-256', 'aac'],
  ],
  [['MP3-V0', 'mp3']],
  [
    ['MP3-320', 'mp3'],
    ['AAC-320', 'aac'],
  ],
  [
    ['FLAC', 'flac'],
    ['ALAC', 'alac'],
    ['APE', 'ape'],
    ['WavPack', 'wavpack'],
    ['WAV', 'wav'],
  ],
  [
    ['FLAC 24bit', 'flac'],
    ['ALAC 24bit', 'alac'],
    ['DSD', 'dsd'],
  ],
];

const losslessFormats = new Set<AudioFormat>(['flac', 'alac', 'ape', 'wavpack', 'wav', 'dsd']);

export const isLossless = (format: AudioFormat): boolean => losslessFormats.has(format);

/** Every music quality a profile can allow, worst to best. */
export const musicQualities: readonly MusicQuality[] = groups.flatMap((group, order) =>
  group.map(([name, format]) => ({ name, format, lossless: isLossless(format), order })),
);

const lossyName: Partial<Record<AudioFormat, string>> = {
  wma: 'WMA',
  vorbis: 'Vorbis',
  opus: 'Opus',
};
const losslessName: Partial<Record<AudioFormat, string>> = {
  flac: 'FLAC',
  alac: 'ALAC',
  ape: 'APE',
  wavpack: 'WavPack',
  wav: 'WAV',
  dsd: 'DSD',
};

const byBitrate = (prefix: 'MP3' | 'AAC', kbps: number | undefined) => {
  if (kbps === undefined) return prefix;
  if (kbps >= 320) return `${prefix}-320`;
  if (kbps >= 224) return `${prefix}-256`;
  if (kbps >= 160) return `${prefix}-192`;
  return `${prefix}-128`;
};

/** The quality a release's encoding gives, or undefined when the name gives no format. */
export function musicQualityOf(
  music: Pick<ParsedMusic, 'format' | 'bitrateKbps' | 'vbr' | 'bitDepth'>,
): string | undefined {
  const { format, bitrateKbps, vbr, bitDepth } = music;
  if (format === undefined) return undefined;
  if (format === 'mp3') {
    if (vbr === 'V0') return 'MP3-V0';
    // V1 is between the two. It is rare, so it counts as the lower.
    if (vbr === 'V1' || vbr === 'V2') return 'MP3-V2';
    return byBitrate('MP3', bitrateKbps);
  }
  if (format === 'aac') return byBitrate('AAC', bitrateKbps);
  if ((format === 'flac' || format === 'alac') && bitDepth !== undefined && bitDepth > 16) {
    return `${losslessName[format] ?? ''} 24bit`;
  }
  return losslessName[format] ?? lossyName[format];
}
