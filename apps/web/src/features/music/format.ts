import type { AlbumType, AudioFormat, MusicArtist, ParsedMusic } from '@arrhub/contracts';

const formatNames: Record<AudioFormat, string> = {
  flac: 'FLAC',
  alac: 'ALAC',
  ape: 'APE',
  wavpack: 'WavPack',
  wav: 'WAV',
  dsd: 'DSD',
  mp3: 'MP3',
  aac: 'AAC',
  opus: 'Opus',
  vorbis: 'Vorbis',
  wma: 'WMA',
};

/**
 * How a release is encoded, as people read it: its format, then its bitrate or LAME preset, then its
 * bit depth and sample rate, such as "FLAC · 24-bit/96 kHz" or "MP3 · 320 kbps". Undefined when
 * its name gives no format.
 */
export const encodingOf = (music: ParsedMusic | undefined): string | undefined => {
  if (music?.format === undefined) return undefined;
  const { format, vbr, bitrateKbps, bitDepth, sampleRateKhz } = music;
  const rate =
    vbr === undefined
      ? bitrateKbps === undefined
        ? undefined
        : `${String(bitrateKbps)} kbps`
      : vbr === 'other'
        ? 'VBR'
        : vbr;
  const resolution = [
    bitDepth === undefined ? undefined : `${String(bitDepth)}-bit`,
    sampleRateKhz === undefined ? undefined : `${String(sampleRateKhz)} kHz`,
  ]
    .filter(Boolean)
    .join('/');
  return [formatNames[format], rate, resolution].filter(Boolean).join(' · ');
};

/** A track's length, such as 3:07, or 1:02:44 past an hour. */
export const formatLength = (seconds: number): string => {
  const whole = Math.max(0, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${String(minutes)}:${rest}`;
};

/** An album's whole length in minutes, such as "42 min". */
export const formatRunningTime = (seconds: number): string =>
  `${String(Math.max(1, Math.round(seconds / 60)))} min`;

export const albumTypeLabels: Record<AlbumType, string> = {
  album: 'Albums',
  ep: 'EPs',
  single: 'Singles',
  broadcast: 'Broadcasts',
  other: 'Other',
};

/** Such as "Group · GB · 2009–2021". */
export const artistFacts = (
  artist: Pick<MusicArtist, 'type' | 'country' | 'beginYear' | 'endYear'>,
): string => {
  const { type, country, beginYear, endYear } = artist;
  const years =
    beginYear === undefined
      ? undefined
      : endYear === undefined
        ? `${String(beginYear)}–`
        : `${String(beginYear)}–${String(endYear)}`;
  return [type, country, years].filter(Boolean).join(' · ');
};

/** The letters on an artist's round tile, as there are no artist pictures. */
export const initialsOf = (name: string): string => {
  const words = name
    .replace(/^the\s+/i, '')
    .split(/\s+/)
    .filter((word) => /\p{L}|\p{N}/u.test(word));
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? '')
    .join('');
};

/** Such as "3 albums" or "1 album". */
export const countOf = (count: number, one: string, many = `${one}s`): string =>
  `${String(count)} ${count === 1 ? one : many}`;
