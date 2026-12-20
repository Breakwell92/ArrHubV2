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
      seasons: [],
      episodes: [],
      absoluteEpisodes: [],
      audioLanguages: [],
      subtitleLanguages: [],
      proper: false,
      repack: false,
      ...this.#known[releaseName],
      rawTitle: releaseName,
    };
  }
}
