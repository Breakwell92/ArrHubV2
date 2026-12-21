import { metadataRoutes, PluginError } from '@arrhub/contracts';
import type { DiscoverRow, DiscoverUnavailable, MediaType, Title } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { resultMaker } from '../metadata-result.js';
import { toSections } from './sections.js';
import type { TypeRows } from './sections.js';

/** The media types Discover suggests, in the order their titles come in a mixed row. */
const mediaTypes = ['film', 'series', 'anime'] as const satisfies readonly MediaType[];
/** The media types whose suggestions come from TMDB, which needs a key. */
const fromTmdb: ReadonlySet<MediaType> = new Set(['film', 'series']);
/** Library titles, most recently added first, that "Because you have" rows may be based on. */
const seedsPerType = 3;
// Kind to TMDB's rate limits. A failure is tried again sooner.
const keepMs = 6 * 60 * 60 * 1000;
const retryMs = 5 * 60 * 1000;

interface Cached {
  /** The seeds asked about, so adding a title asks again. */
  key: string;
  expires: number;
  /** Undefined when the provider failed. */
  rows: Promise<readonly DiscoverRow[] | undefined>;
}

/**
 * Rows of titles to browse from each media module's metadata provider, kept in memory for a
 * while. Whether each title is in the library is worked out fresh on every request. Display only:
 * TMDB data here must never reach a model.
 */
export default defineFeature(({ route, registry, database, config, log }) => {
  const cache = new Map<MediaType, Cached>();
  const failing = new Set<MediaType>();
  /** Media types whose last answer was TMDB refusing the key. */
  const refused = new Set<MediaType>();

  const fetchRows = async (mediaType: MediaType, seeds: readonly Title[]) => {
    const module = registry.mediaTypes.get(mediaType);
    if (!module) return [];
    try {
      const rows = await module.metadata.discover({ mediaType, library: seeds });
      failing.delete(mediaType);
      refused.delete(mediaType);
      return rows;
    } catch (error) {
      if (error instanceof PluginError && error.kind === 'auth' && fromTmdb.has(mediaType)) {
        refused.add(mediaType);
      }
      if (!failing.has(mediaType)) {
        failing.add(mediaType);
        const reason = error instanceof PluginError ? error.message : String(error);
        log.warn({ mediaType, reason }, 'Discover has no suggestions from this provider');
      }
      return undefined;
    }
  };

  const rowsOf = (mediaType: MediaType, seeds: readonly Title[]) => {
    const key = seeds.map((title) => title.id).join(',');
    const cached = cache.get(mediaType);
    if (cached && cached.key === key && cached.expires > Date.now()) return cached.rows;
    const entry: Cached = { key, expires: Date.now() + keepMs, rows: fetchRows(mediaType, seeds) };
    void entry.rows.then((rows) => {
      if (rows === undefined) entry.expires = Date.now() + retryMs;
    });
    cache.set(mediaType, entry);
    return entry.rows;
  };

  /** Why a media type has no rows, when it is a provider that isn't set up. */
  const unavailableOf = (mediaType: MediaType): DiscoverUnavailable | undefined => {
    if (!fromTmdb.has(mediaType)) return undefined;
    // The film and series modules are there without a key, but TMDB isn't.
    if (!registry.metadata.get('tmdb')) return { mediaType, reason: 'tmdb_key_missing' };
    if (refused.has(mediaType)) return { mediaType, reason: 'tmdb_key_refused' };
    return undefined;
  };

  route(metadataRoutes.discover).handle(async () => {
    const titles = database.titles.list();
    const missing = new Set(
      mediaTypes.filter((mediaType) => unavailableOf(mediaType)?.reason === 'tmdb_key_missing'),
    );
    const answers = await Promise.all(
      mediaTypes.map(async (mediaType): Promise<TypeRows | undefined> => {
        // Asking would only fail.
        if (missing.has(mediaType)) return undefined;
        const seeds = titles
          .filter((title) => title.mediaType === mediaType)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .slice(0, seedsPerType);
        const rows = await rowsOf(mediaType, seeds);
        return rows && { rows, seeds };
      }),
    );
    const found = answers.filter((answer) => answer !== undefined);
    if (found.length === 0) fail(502, 'No metadata provider could suggest anything');

    const toResult = resultMaker({ database, config });
    const unavailable = mediaTypes.flatMap((mediaType) => unavailableOf(mediaType) ?? []);
    return { rows: toSections(found, toResult), unavailable };
  });
});
