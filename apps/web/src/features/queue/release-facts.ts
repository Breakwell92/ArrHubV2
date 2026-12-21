/**
 * The episode and quality a release name states, for showing. A download carries only its name, so
 * this is a light reading of it, not the parser's: what it can't tell is left out.
 */
export interface ReleaseFacts {
  /** Such as S01E03, S02 for a season pack, or Episode 6 for an anime numbered from the start. */
  episode: string | undefined;
  /** Such as WEB-DL 1080p or Remux 2160p. */
  quality: string | undefined;
}

const pad = (number: string) => number.padStart(2, '0');

const episodeOf = (name: string): string | undefined => {
  const numbered = /\bS(\d{1,2})[ ._-]?E(\d{1,4})(?:[-E]+(\d{1,4}))?\b/i.exec(name);
  if (numbered) {
    const [, season = '', first = '', last] = numbered;
    const range = last === undefined ? '' : `–E${pad(last)}`;
    return `S${pad(season)}E${pad(first)}${range}`;
  }
  const season = /\bS(\d{1,2})\b/i.exec(name);
  if (season) return `S${pad(season[1] ?? '')}`;
  // Anime, such as "[Group] Title - 06 [1080p]".
  const absolute = /\s-\s(\d{1,4})(?:v\d)?(?=\s|\[|\(|$)/.exec(name);
  if (absolute) return `Episode ${String(Number(absolute[1]))}`;
  return undefined;
};

const sources: [RegExp, string][] = [
  [/\bremux\b/i, 'Remux'],
  [/\bblu-?ray\b|\bbdrip\b|\bbrrip\b/i, 'Blu-ray'],
  [/\bweb-?dl\b/i, 'WEB-DL'],
  [/\bweb-?rip\b/i, 'WEBRip'],
  [/\bweb\b/i, 'WEB'],
  [/\bhdtv\b/i, 'HDTV'],
  [/\bdvd(?:rip)?\b/i, 'DVD'],
];

const qualityOf = (name: string): string | undefined => {
  const resolution = /\b(480|576|720|1080|2160)p\b/i.exec(name)?.[1];
  const source = sources.find(([pattern]) => pattern.test(name))?.[1];
  const parts = [source, resolution && `${resolution}p`].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : undefined;
};

export const releaseFacts = (name: string): ReleaseFacts => ({
  episode: episodeOf(name),
  quality: qualityOf(name),
});
