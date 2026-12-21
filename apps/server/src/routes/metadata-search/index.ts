import { metadataRoutes, PluginError } from '@arrhub/contracts';
import type { MediaType, MetadataTitle } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { resultMaker } from '../metadata-result.js';
import { rank, splitYear } from './rank.js';

/** The media types searched when none is asked for, in the order their results take turns. */
const mediaTypes = ['film', 'series', 'anime'] as const satisfies readonly MediaType[];
/** Fewer letters than this find too much to be useful. */
const shortest = 2;

/**
 * Looks up titles to add in each media module's metadata provider, best match first, with each
 * one's library state. Display only: TMDB data here must never reach a model.
 */
export default defineFeature(({ route, registry, database, config, log }) => {
  // Each provider's failure is logged once, until it answers again.
  const failing = new Set<MediaType>();

  const searchOne = async (
    mediaType: MediaType,
    text: string,
  ): Promise<MetadataTitle[] | undefined> => {
    const module = registry.mediaTypes.get(mediaType);
    if (!module) return [];
    try {
      const found = await module.metadata.search({ mediaType, text });
      failing.delete(mediaType);
      // A provider may know other media types. Only this one's belong here.
      return found.filter((title) => title.mediaType === mediaType);
    } catch (error) {
      if (!failing.has(mediaType)) {
        failing.add(mediaType);
        const reason = error instanceof PluginError ? error.message : String(error);
        log.warn({ mediaType, reason }, 'The title search has no results from this provider');
      }
      return undefined;
    }
  };

  route(metadataRoutes.search).handle(async ({ query }) => {
    const search = splitYear(query.query);
    if (search.query.length < shortest) return { results: [] };
    const asked = query.mediaType ? [query.mediaType] : mediaTypes;
    const answers = await Promise.all(asked.map((mediaType) => searchOne(mediaType, search.text)));
    const found = answers.filter((answer) => answer !== undefined);
    if (found.length === 0) fail(502, 'No metadata provider could search');
    return { results: rank(search, found).map(resultMaker({ database, config })) };
  });
});
