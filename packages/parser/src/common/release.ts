import type { ParsedRelease } from '@arrhub/contracts';

/** What every parser returns for a name it can't read. */
export const unreadRelease = (rawTitle: string): ParsedRelease => ({
  rawTitle,
  alternativeTitles: [],
  seasons: [],
  episodes: [],
  absoluteEpisodes: [],
  complete: false,
  audioLanguages: [],
  subtitleLanguages: [],
  languageTokens: [],
  proper: false,
  repack: false,
});
