import { metadataRoutes, PluginError } from '@arrhub/contracts';
import type { DiscoverRow, MediaType, Title } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { resultMaker } from '../metadata-result.js';
import { toSections } from './sections.js';
import type { TypeRows } from './sections.js';

/** The media types Discover suggests, in the order their titles come in a mixed row. */
const mediaTypes = ['film', 'series', 'anime'] as const satisfies readonly MediaType[];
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

  const fetchRows = async (mediaType: MediaType, seeds: readonly Title[]) => {
    const module = registry.mediaTypes.get(mediaType);
    if (!module) return [];
    try {
      const rows = await module.metadata.discover({ mediaType, library: seeds });
      failing.delete(mediaType);
      return rows;
    } catch (error) {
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

  route(metadataRoutes.discover).handle(async () => {
    const titles = database.titles.list();
    const answers = await Promise.all(
      mediaTypes.map(async (mediaType): Promise<TypeRows | undefined> => {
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
    return { rows: toSections(found, toResult) };
  });
});
