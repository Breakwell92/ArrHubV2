/**
 * A last check that no TMDB data leaves through a tool. It can't know where every string came
 * from, so it looks for what only TMDB gives ArrHub: TMDB ids and addresses, and the fields the
 * library fills from it (overviews, posters, backdrops, alternative titles, ratings). Tools
 * must still build their answers from allowed sources; this catches the obvious slips.
 */

/** The keys only TMDB fills, in lower case. */
export const tmdbKeys: ReadonlySet<string> = new Set(
  [
    'tmdb',
    'tmdbId',
    'overview',
    'posterUrl',
    'posterPath',
    'backdropUrl',
    'backdropPath',
    'alternativeTitles',
    'voteAverage',
    'voteCount',
    'popularity',
    'cast',
    'crew',
  ].map((key) => key.toLowerCase()),
);

const tmdbText = /themoviedb\.org|image\.tmdb\.org|api\.tmdb\.org/i;

/** The path of the first TMDB-looking key or value, such as `items.0.overview`, or undefined. */
export const findTmdbData = (value: unknown, path = ''): string | undefined => {
  if (typeof value === 'string') {
    if (tmdbText.test(value)) return path || '(text)';
    // A tool's text is often JSON, so look inside it too.
    if (/^\s*[[{]/.test(value)) {
      try {
        return findTmdbData(JSON.parse(value) as unknown, path);
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, item] of Object.entries(value)) {
    const here = path === '' ? key : `${path}.${key}`;
    if (!Array.isArray(value) && tmdbKeys.has(key.toLowerCase())) return here;
    const found = findTmdbData(item, here);
    if (found !== undefined) return found;
  }
  return undefined;
};
