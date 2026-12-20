import type { ParsedRelease } from '../domain/index.js';
import type { ReleaseParser } from '../plugins/index.js';

/** Knows only the names it is given. Any other comes back as unreadable. */
export class FakeReleaseParser implements ReleaseParser {
  readonly #known: Record<string, Partial<ParsedRelease>>;

  constructor(known: Record<string, Partial<ParsedRelease>> = {}) {
    this.#known = known;
  }

  parse(releaseName: string): ParsedRelease {
    return {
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
      ...this.#known[releaseName],
      rawTitle: releaseName,
    };
  }
}
