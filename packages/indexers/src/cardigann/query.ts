import type { IndexerQuery } from '@arrhub/contracts';
import type { CardigannDefinition, SearchMode } from './definition.js';
import { applyFilters } from './filters.js';
import type { Value } from './template.js';

/** The variables a search sets, by full name, and the site categories it searches. */
export interface SearchVariables {
  variables: Map<string, Value>;
  siteCategories: string[];
}

/**
 * What to ask the site for, or undefined when none of its categories fit the query. A search with
 * an id leaves the keywords empty, as Prowlarr does, because sites read both together.
 */
export function queryVariables(
  query: IndexerQuery,
  definition: CardigannDefinition,
): SearchVariables | undefined {
  const siteCategories = matchingCategories(query, definition);
  if (siteCategories.length === 0) return undefined;
  const { modes } = definition;
  const set: Record<string, string | undefined> = {};
  let mode: SearchMode = 'search';
  let keywords = '';

  if (query.kind === 'text') {
    keywords = query.text.trim();
  } else if (query.kind === 'film') {
    if (modes['movie-search']) mode = 'movie-search';
    set['.Query.Movie'] = query.title;
    set['.Query.Year'] = query.year === undefined ? undefined : String(query.year);
    const imdb = imdbId(query.externalIds?.imdb);
    if (imdb && modes['movie-search']?.has('imdbid')) {
      Object.assign(set, imdbVariables(imdb));
    } else {
      keywords = query.year === undefined ? query.title : `${query.title} ${String(query.year)}`;
    }
  } else {
    const { title, season, episode, externalIds } = query;
    const tv = modes['tv-search'];
    if (tv) mode = 'tv-search';
    const code = `S${pad(season)}${episode === undefined ? '' : `E${pad(episode)}`}`;
    Object.assign(set, {
      '.Query.Series': title,
      '.Query.Season': String(season),
      '.Query.Ep': episode === undefined ? undefined : String(episode),
      '.Query.Episode': code,
    });
    const tvdb = /^\d+$/.test(externalIds?.tvdb ?? '') ? externalIds?.tvdb : undefined;
    const imdb = imdbId(externalIds?.imdb);
    if (tvdb && tv?.has('tvdbid')) {
      set['.Query.TVDBID'] = tvdb;
    } else if (imdb && tv?.has('imdbid') && definition.allowTvSearchImdb) {
      Object.assign(set, imdbVariables(imdb));
    } else {
      keywords = `${title} ${code}`;
    }
  }

  const variables = new Map<string, Value>(Object.entries(set));
  variables.set(
    '.Query.Type',
    mode === 'search' ? 'search' : mode === 'tv-search' ? 'tvsearch' : 'movie',
  );
  variables.set('.Query.Q', keywords);
  variables.set('.Query.Keywords', keywords);
  variables.set('.Categories', siteCategories);
  return { variables, siteCategories };
}

/** `.Keywords`: the keywords after the definition's keyword filters. */
export function withKeywords(
  variables: Map<string, Value>,
  definition: CardigannDefinition,
): Map<string, Value> {
  const keywords = String(variables.get('.Query.Keywords') ?? '');
  variables.set(
    '.Keywords',
    applyFilters(keywords, definition.search.keywordsFilters, variables).trim(),
  );
  return variables;
}

/** The site's categories for the query's media type and platform. */
function matchingCategories(query: IndexerQuery, { categories }: CardigannDefinition): string[] {
  const { mediaType, platform, kind, categories: chosen } = query;
  // Chosen for this indexer, such as a game category map changed in the settings.
  if (chosen !== undefined) {
    return categories
      .filter(({ category }) => chosen.includes(category.id))
      .map(({ siteId }) => siteId);
  }
  return categories
    .filter(
      ({ category: { mediaTypes, platforms } }) =>
        (mediaTypes.includes(mediaType) ||
          // Anime films are often in the film categories.
          (mediaType === 'anime' && kind === 'film' && mediaTypes.includes('film'))) &&
        (platform === undefined || platforms.includes(platform)),
    )
    .map(({ siteId }) => siteId);
}

/** Every category ArrHub uses, for a test. */
export function testVariables(definition: CardigannDefinition): Map<string, Value> {
  const used = definition.categories.filter(({ category }) => category.mediaTypes.length > 0);
  return new Map<string, Value>([
    ['.Query.Type', 'search'],
    ['.Query.Q', ''],
    ['.Query.Keywords', ''],
    ['.Categories', used.map(({ siteId }) => siteId)],
  ]);
}

function imdbId(value: string | undefined): string | undefined {
  const digits = /^(?:tt)?(\d{5,10})$/.exec(value ?? '')?.[1];
  return digits === undefined ? undefined : `tt${digits.padStart(7, '0')}`;
}

const imdbVariables = (imdb: string) => ({
  '.Query.IMDBID': imdb,
  '.Query.IMDBIDShort': imdb.slice(2),
});

const pad = (value: number): string => String(value).padStart(2, '0');
