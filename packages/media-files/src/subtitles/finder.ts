import { chooseSubtitle } from './choose.js';
import type { OpenSubtitlesClient, SubtitleQuery, SubtitleResult } from './client.js';
import { openSubtitlesHash } from './hash.js';
import { findSidecars, hasEnglishSidecar, saveSidecar } from './sidecars.js';
import type { Sidecar } from './sidecars.js';

/** A video in the library, and what is known about what it holds. */
export interface SubtitleTarget {
  path: string;
  kind: 'film' | 'episode';
  /** The film's ids, or the series' for an episode. */
  imdbId?: string;
  tmdbId?: string;
  /** The film's or series' name, for when there are no ids. */
  title?: string;
  year?: number;
  seasonNumber?: number;
  episodeNumber?: number;
}

export type FindOutcome =
  | { status: 'saved'; sidecar: Sidecar; hashMatch: boolean }
  | { status: 'present'; sidecar: Sidecar }
  | { status: 'not_found' };

export interface FinderOptions {
  client: Pick<OpenSubtitlesClient, 'search' | 'download'>;
  hash?: (path: string) => Promise<string>;
}

/** The search by what the file is, when its hash finds nothing. Undefined without enough to go on. */
export const describedQuery = (target: SubtitleTarget): SubtitleQuery | undefined => {
  const { kind, imdbId, tmdbId, title, year, seasonNumber, episodeNumber } = target;
  if (kind === 'episode') {
    if (seasonNumber === undefined || episodeNumber === undefined) return undefined;
    const episode = { type: 'episode' as const, seasonNumber, episodeNumber };
    if (imdbId) return { ...episode, parentImdbId: imdbId };
    if (tmdbId) return { ...episode, parentTmdbId: tmdbId };
    return title ? { ...episode, query: title } : undefined;
  }
  if (imdbId) return { type: 'movie', imdbId };
  if (tmdbId) return { type: 'movie', tmdbId };
  return title ? { type: 'movie', query: title, ...(year !== undefined && { year }) } : undefined;
};

/**
 * Finds English subtitles for a video and saves them beside it. First by the file's hash, which
 * finds subtitles timed for this very file, then by its ids or name, with the season and episode.
 * Nothing is searched when English subtitles are already beside it.
 */
export class SubtitleFinder {
  readonly #client: FinderOptions['client'];
  readonly #hash: (path: string) => Promise<string>;

  constructor({ client, hash = openSubtitlesHash }: FinderOptions) {
    this.#client = client;
    this.#hash = hash;
  }

  async find(target: SubtitleTarget, options: { signal?: AbortSignal } = {}): Promise<FindOutcome> {
    const present = (await findSidecars(target.path)).find((sidecar) =>
      hasEnglishSidecar([sidecar]),
    );
    if (present) return { status: 'present', sidecar: present };

    const movieHash = await this.#hash(target.path);
    // Only results made for this hash: a search by hash alone may bring others too.
    const byHash = (await this.#client.search({ movieHash }, options)).filter(
      (result: SubtitleResult) => result.attributes.moviehash_match === true,
    );
    let chosen = chooseSubtitle(byHash);
    if (!chosen) {
      const query = describedQuery(target);
      if (query) chosen = chooseSubtitle(await this.#client.search(query, options));
    }
    if (!chosen) return { status: 'not_found' };

    const { content } = await this.#client.download(chosen.fileId, options);
    const sidecar = await saveSidecar(target.path, content, {
      hearingImpaired: chosen.hearingImpaired,
    });
    return { status: 'saved', sidecar, hashMatch: chosen.hashMatch };
  }
}
