import type { LanguageCode } from '@arrhub/contracts';
import { readLanguageList, toCodes } from './language-names.js';
import type { Tracks } from './tracks.js';

/** What one source says, before the stage weighs the sources against each other. */
export interface Hint {
  audio: LanguageCode[];
  subtitles: LanguageCode[];
  confidence: number;
  reason: string;
}

/** How far each source is trusted to name the audio. */
export const confidence = {
  mediainfo: 0.9,
  audio_label: 0.85,
  attribute: 0.75,
  language_label: 0.7,
  rawAnime: 0.6,
  subtitlesOnly: 0.5,
} as const;

/** What the tracks a details page lists say. */
export function trackHint(tracks: Tracks): Hint | undefined {
  const { audio, subtitles, audioSource } = tracks;
  if (!audioSource && !subtitles.length) return undefined;
  const from = audioSource === 'mediainfo' ? 'MediaInfo on the details page' : 'The details page';
  return {
    audio,
    subtitles,
    confidence: audioSource ? confidence[audioSource] : confidence.subtitlesOnly,
    reason: `${from} lists ${describe(audio, subtitles)}`,
  };
}

/** The Torznab `language` and `subs` attributes, which some trackers fill in. */
export function attributeHint(
  attributes: Readonly<Record<string, readonly string[]>>,
): Hint | undefined {
  const audio = readLanguageList((attributes.language ?? []).join(','));
  const subtitles = readLanguageList((attributes.subs ?? []).join(','));
  if (!audio.length && !subtitles.length) return undefined;
  return {
    audio,
    subtitles,
    confidence: audio.length ? confidence.attribute : confidence.subtitlesOnly,
    reason: `The indexer lists ${describe(audio, subtitles)}`,
  };
}

const describe = (audio: readonly string[], subtitles: readonly string[]): string =>
  [
    ...(audio.length ? [`audio ${audio.join(', ')}`] : []),
    ...(subtitles.length ? [`subtitles ${subtitles.join(', ')}`] : []),
  ].join(' and ');

/**
 * What the indexer's category names say, as on Nyaa: a raw anime is in Japanese without subtitles,
 * and an English-translated one has English subtitles but any audio. Other categories say nothing.
 */
export function categoryHint(names: readonly string[]): Hint | undefined {
  for (const name of names) {
    const lower = name.toLowerCase();
    if (/\bnon-english\b/.test(lower)) continue;
    if (/\braw\b/.test(lower) && /\banime\b/.test(lower)) {
      return {
        audio: toCodes(['ja']),
        subtitles: [],
        confidence: confidence.rawAnime,
        reason: `The indexer files it as ${name}, untranslated Japanese`,
      };
    }
    if (/\benglish-translated\b/.test(lower)) {
      return {
        audio: [],
        subtitles: toCodes(['en']),
        confidence: confidence.subtitlesOnly,
        reason: `The indexer files it as ${name}, so it has English subtitles`,
      };
    }
  }
  return undefined;
}
