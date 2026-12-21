import type { LanguageCode, MediaInfo } from '@arrhub/contracts';
import { baseLanguage } from '../../verdict/languages.js';

/** What ffprobe read from one downloaded file. */
export interface ProbedFile {
  path: string;
  info: MediaInfo;
}

/** Confidence when every audio track carries a language tag. Tags are set by whoever muxed the file. */
export const taggedConfidence = 0.95;
/** Confidence when a speech model named at least one track's language from a short sample. */
export const speechConfidence = 0.85;
/**
 * Confidence when some audio stays unknown, files could not be read, or the files disagree. It sits
 * below the default threshold, so a file that seems wrong is held for a choice, not failed.
 */
export const partialConfidence = 0.6;

export interface TrackReading {
  audio: LanguageCode[];
  subtitles: LanguageCode[];
  confidence: number;
  reasons: string[];
  /** One line for each file. */
  evidence: string[];
}

export interface ReadTracksOptions {
  /**
   * Languages a speech model found for untagged audio, by the track's position among the file's
   * audio tracks. A season pack is muxed the same way throughout, so one file's answer serves all.
   */
  identified?: ReadonlyMap<number, LanguageCode>;
  /** How many downloaded files ffprobe could not read. */
  unreadable?: number;
}

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

/** The codes in every list, by base language, in the order of the first. */
function common(lists: readonly (readonly LanguageCode[])[]): LanguageCode[] {
  const [first = [], ...rest] = lists;
  return unique(
    first.filter((code) =>
      rest.every((list) => list.some((other) => baseLanguage(other) === baseLanguage(code))),
    ),
  );
}

function unique(codes: readonly LanguageCode[]): LanguageCode[] {
  const seen = new Set<string>();
  return codes.filter((code) => {
    const base = baseLanguage(code);
    if (seen.has(base)) return false;
    seen.add(base);
    return true;
  });
}

/**
 * Reads the audio and subtitle languages from what ffprobe found. A release meets a preference only
 * if every file does, so the result holds the languages that every file has. Undefined when no audio
 * language is known at all.
 */
export function readTracks(
  files: readonly ProbedFile[],
  { identified = new Map(), unreadable = 0 }: ReadTracksOptions = {},
): TrackReading | undefined {
  const audioLists: LanguageCode[][] = [];
  const subtitleLists: LanguageCode[][] = [];
  const evidence: string[] = [];
  let unknown = 0;
  let spoken = 0;

  for (const { path, info } of files) {
    const audio: LanguageCode[] = [];
    const shown: string[] = [];
    info.audio.forEach((track, position) => {
      const heard = track.language ? undefined : identified.get(position);
      const language = track.language ?? heard;
      if (language) audio.push(language);
      else unknown += 1;
      if (heard) spoken += 1;
      shown.push(language ? `${language}${heard ? ' (speech)' : ''}` : 'untagged');
    });
    const subtitles = unique(info.subtitles.flatMap(({ language }) => language ?? []));
    if (audio.length > 0) audioLists.push(unique(audio));
    subtitleLists.push(subtitles);
    const subs = subtitles.length > 0 ? subtitles.join(', ') : 'none';
    evidence.push(`${fileName(path)}: audio ${shown.join(', ') || 'none'}; subtitles ${subs}`);
  }
  if (audioLists.length === 0) return undefined;

  const reasons: string[] = [];
  let confidence = spoken > 0 ? speechConfidence : taggedConfidence;
  reasons.push(
    spoken > 0
      ? 'a speech model named the language of the untagged audio'
      : 'the audio tracks of the downloaded file are tagged',
  );
  let audio = common(audioLists);
  if (audio.length === 0) {
    audio = unique(audioLists.flat());
    confidence = Math.min(confidence, partialConfidence);
    reasons.push('the downloaded files have different audio languages');
  }
  if (unknown > 0) {
    confidence = Math.min(confidence, partialConfidence);
    reasons.push(
      `${String(unknown)} audio ${unknown === 1 ? 'track has' : 'tracks have'} no language`,
    );
  }
  if (unreadable > 0) {
    confidence = Math.min(confidence, partialConfidence);
    reasons.push(`ffprobe could not read ${String(unreadable)} of the files`);
  }
  return { audio, subtitles: common(subtitleLists), confidence, reasons, evidence };
}
