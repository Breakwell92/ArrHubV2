import { PluginError, type IndexerCapabilities, type IndexerCategory } from '@arrhub/contracts';
import type { XmlElement } from '@rgrove/parse-xml';
import { describeCategory } from './categories.js';
import { childOf, childrenOf, toInteger } from './xml.js';

/** The ids a search can use, with their parameters, best first. */
export const idParameters = {
  film: { imdb: 'imdbid', tmdb: 'tmdbid' },
  episode: { tvdb: 'tvdbid', imdb: 'imdbid', tmdb: 'tmdbid' },
} as const;

type SearchMode = ReadonlySet<string> | undefined;

export interface TorznabCaps {
  capabilities: IndexerCapabilities;
  /** The parameters each kind of search takes, or undefined when the indexer doesn't have it. */
  modes: { search: SearchMode; movie: SearchMode; tvsearch: SearchMode };
  /** The most results it gives at once, when it says. */
  maxResults: number | undefined;
}

export function readCaps(root: XmlElement): TorznabCaps {
  if (root.name !== 'caps') {
    throw new PluginError('bad_response', 'the indexer did not say what it can do');
  }
  const searching = childOf(root, 'searching');
  // Old Newznab sites leave supportedParams out. The defaults are from Sonarr's
  // NewznabCapabilities.cs (GPL-3.0).
  const modes = {
    search: readMode(searching, 'search', 'q'),
    movie: readMode(searching, 'movie-search', 'q'),
    tvsearch: readMode(searching, 'tv-search', 'q,season,ep'),
  };
  return {
    capabilities: {
      categories: readCategories(childOf(root, 'categories')),
      filmIds: supportedIds(idParameters.film, modes.movie),
      // An id alone would return every season.
      episodeIds: modes.tvsearch?.has('season')
        ? supportedIds(idParameters.episode, modes.tvsearch)
        : [],
    },
    modes,
    maxResults: toInteger(childOf(root, 'limits')?.attributes.max) || undefined,
  };
}

const supportedIds = <K extends string>(
  parameters: Readonly<Record<K, string>>,
  mode: SearchMode,
) => (Object.keys(parameters) as K[]).filter((id) => mode?.has(parameters[id]));

function readMode(searching: XmlElement | undefined, name: string, defaults: string): SearchMode {
  const attributes = childOf(searching, name)?.attributes;
  if (attributes?.available?.toLowerCase() !== 'yes') return undefined;
  const parameters = attributes.supportedParams ?? defaults;
  return new Set(parameters.split(',').map((parameter) => parameter.trim().toLowerCase()));
}

function readCategories(parent: XmlElement | undefined): IndexerCategory[] {
  const elements = childrenOf(parent, 'category').flatMap((category) => [
    category,
    ...childrenOf(category, 'subcat'),
  ]);
  const categories = new Map<number, IndexerCategory>();
  for (const { attributes } of elements) {
    const id = toInteger(attributes.id);
    if (id === undefined || categories.has(id)) continue;
    categories.set(id, describeCategory(id, attributes.name || String(id)));
  }
  return [...categories.values()];
}
