import type { MediaInfo } from '@arrhub/contracts';

export type AudioTrack = MediaInfo['audio'][number];
export type SubtitleTrack = MediaInfo['subtitles'][number];

const languageNames = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' });
  } catch {
    return undefined;
  }
})();

/** Such as "English" for en, or the code itself if the browser doesn't know it. */
export const languageName = (code: string | undefined): string | undefined => {
  if (code === undefined) return undefined;
  try {
    return languageNames?.of(code) ?? code;
  } catch {
    return code;
  }
};

const channelNames: Record<number, string> = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1' };

const codecNames: Record<string, string> = {
  aac: 'AAC',
  ac3: 'Dolby Digital',
  eac3: 'Dolby Digital Plus',
  truehd: 'Dolby TrueHD',
  dts: 'DTS',
  flac: 'FLAC',
  opus: 'Opus',
  mp3: 'MP3',
  ass: 'ASS',
  subrip: 'SRT',
  srt: 'SRT',
  webvtt: 'WebVTT',
  mov_text: 'MP4 text',
  hdmv_pgs_subtitle: 'PGS image',
  dvd_subtitle: 'DVD image',
};

const codecName = (codec: string) => codecNames[codec.toLowerCase()] ?? codec.toUpperCase();

/** Such as "English · 5.1 Dolby Digital · Commentary". */
export const audioLabel = (track: AudioTrack, position: number): string =>
  [
    languageName(track.language) ?? `Track ${String(position + 1)}`,
    `${channelNames[track.channels] ?? `${String(track.channels)} channels`} ${codecName(track.codec)}`,
    track.title,
  ]
    .filter((part) => part !== undefined)
    .join(' · ');

/** Such as "English · SRT · Forced". */
export const subtitleLabel = (track: SubtitleTrack, position: number): string =>
  [
    languageName(track.language) ?? `Subtitles ${String(position + 1)}`,
    codecName(track.codec),
    track.title,
  ]
    .filter((part) => part !== undefined)
    .join(' · ');

/**
 * The audio tracks a browser exposes. Only Safari has them switched on; other browsers play the
 * file's first (default) audio track and give no way to change it.
 */
interface BrowserAudioTrack {
  enabled: boolean;
}
interface BrowserAudioTrackList {
  readonly length: number;
  [index: number]: BrowserAudioTrack | undefined;
}

const audioTracksOf = (video: HTMLVideoElement): BrowserAudioTrackList | undefined =>
  (video as HTMLVideoElement & { audioTracks?: BrowserAudioTrackList }).audioTracks;

/** Whether this browser can switch between the file's audio tracks, once its metadata loads. */
export const canSwitchAudio = (video: HTMLVideoElement, expected: number): boolean => {
  const tracks = audioTracksOf(video);
  return tracks !== undefined && tracks.length === expected && expected > 1;
};

/** Plays the audio track at `position`, in the order the file lists them. */
export const selectAudio = (video: HTMLVideoElement, position: number): boolean => {
  const tracks = audioTracksOf(video);
  if (!tracks || position >= tracks.length) return false;
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (track) track.enabled = index === position;
  }
  return true;
};

/**
 * Whether the browser found the file's subtitles inside it. Browsers rarely do for MKV or MP4,
 * so this is usually false and subtitles need a player app after saving the file.
 */
export const canShowSubtitles = (video: HTMLVideoElement, expected: number): boolean =>
  expected > 0 && video.textTracks.length === expected;

/** Shows the subtitles at `position`, or none for undefined. */
export const selectSubtitles = (video: HTMLVideoElement, position: number | undefined): boolean => {
  const tracks = video.textTracks;
  if (position !== undefined && position >= tracks.length) return false;
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (track) track.mode = index === position ? 'showing' : 'disabled';
  }
  return true;
};
