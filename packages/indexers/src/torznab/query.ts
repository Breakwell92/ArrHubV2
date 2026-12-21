import type { ExternalIds, IndexerQuery } from '@arrhub/contracts';
import { idParameters, type TorznabCaps } from './caps.js';

type Parameters = Record<string, string>;

/** The parameters for a search, or undefined when the indexer has nothing that fits it. */
export function buildSearch(query: IndexerQuery, caps: TorznabCaps): Parameters | undefined {
  const categories = matchingCategories(query, caps);
  const search = chooseSearch(query, caps);
  if (categories.length === 0 || !search) return undefined;
  return { ...search, cat: categories.join(','), ...commonParameters(caps) };
}

/** Asks for the newest releases in every category ArrHub uses. */
export function buildTestSearch(caps: TorznabCaps): Parameters {
  const { search, tvsearch } = caps.modes;
  const used = caps.capabilities.categories.filter(({ mediaTypes }) => mediaTypes.length > 0);
  return {
    t: search ? 'search' : tvsearch ? 'tvsearch' : 'movie',
    ...(used.length > 0 && { cat: used.map(({ id }) => id).join(',') }),
    ...commonParameters(caps),
  };
}

const commonParameters = ({ maxResults }: TorznabCaps): Parameters => ({
  extended: '1',
  ...(maxResults !== undefined && { limit: String(Math.min(maxResults, 100)) }),
});

function matchingCategories(query: IndexerQuery, { capabilities }: TorznabCaps): number[] {
  const { mediaType, platform, kind, categories } = query;
  // Chosen for this indexer, such as a game category map changed in the settings.
  if (categories !== undefined) {
    return capabilities.categories.filter(({ id }) => categories.includes(id)).map(({ id }) => id);
  }
  return capabilities.categories
    .filter(
      ({ mediaTypes, platforms }) =>
        (mediaTypes.includes(mediaType) ||
          // Anime films are often in the film categories.
          (mediaType === 'anime' && kind === 'film' && mediaTypes.includes('film'))) &&
        (platform === undefined || platforms.includes(platform)),
    )
    .map(({ id }) => id);
}

// Title searches use t=search where they can, because some sites return unrelated releases for
// t=movie without an id. From Prowlarr's NewznabRequestGenerator.cs (GPL-3.0).
function chooseSearch(
  query: IndexerQuery,
  { modes, capabilities }: TorznabCaps,
): Parameters | undefined {
  if (query.kind === 'text') {
    const { mediaType } = query;
    const isTv = mediaType === 'series' || mediaType === 'anime';
    const ownMode = isTv ? 'tvsearch' : mediaType === 'film' ? 'movie' : 'search';
    const t = modes.search ? 'search' : ownMode;
    const q = query.text.trim();
    return modes[t]?.has('q') ? { t, ...(q && { q }) } : undefined;
  }

  if (query.kind === 'film') {
    const id = chooseId(idParameters.film, query.externalIds, capabilities.filmIds);
    if (id) return { t: 'movie', ...id };
    const q = query.year === undefined ? query.title : `${query.title} ${String(query.year)}`;
    const t = modes.search?.has('q') ? 'search' : 'movie';
    return modes[t]?.has('q') ? { t, q } : undefined;
  }

  const { title, season, episode } = query;
  const tv = modes.tvsearch;
  if (tv?.has('season') && (episode === undefined || tv.has('ep'))) {
    const numbers = {
      // Some sites read a plain 0 as no season at all.
      season: season === 0 ? '00' : String(season),
      ...(episode !== undefined && { ep: String(episode) }),
    };
    const id = chooseId(idParameters.episode, query.externalIds, capabilities.episodeIds);
    if (id) return { t: 'tvsearch', ...id, ...numbers };
    if (tv.has('q')) return { t: 'tvsearch', q: title, ...numbers };
  }
  if (!modes.search?.has('q')) return undefined;
  const code = `S${pad(season)}${episode === undefined ? '' : `E${pad(episode)}`}`;
  return { t: 'search', q: `${title} ${code}` };
}

/** Only one id, because some sites want every id they are given to match. */
function chooseId(
  parameters: Partial<Record<keyof ExternalIds, string>>,
  ids: ExternalIds | undefined,
  supported: readonly (keyof ExternalIds)[],
): Parameters | undefined {
  for (const key of supported) {
    // IMDb ids go without their tt, as Newznab has them.
    const value = /^(?:tt)?(\d+)$/.exec(ids?.[key] ?? '')?.[1];
    const name = parameters[key];
    if (value && name) return { [name]: value };
  }
  return undefined;
}

const pad = (value: number): string => String(value).padStart(2, '0');
