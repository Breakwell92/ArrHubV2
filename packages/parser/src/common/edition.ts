// Ported from Parser.cs in Radarr (src/NzbDrone.Core/Parser).
// Copyright the Radarr contributors, GPL-3.0.

const NAMED_CUT =
  '(?:Special|Rouge|Rogue|Final|Assembly|Imperial|Diamond|Signature|Hunter|Rekall)(?=.(?:Cut|Edition|Version))';
const EXTRA = 'Uncensored|Remastered|Unrated|Uncut|Open.?Matte|IMAX|Fan.?Edit';
const EDITION = [
  `(?:(?:Recut|Extended|Ultimate).)?(?:Director.?s|Collector.?s|Theatrical|Ultimate|Extended|Despecialized|${NAMED_CUT}|\\d{2,3}(?:th)?.Anniversary)(?:.(?:Cut|Edition|Version))?(?:.(?:Extended|${EXTRA}))?`,
  `(?:${EXTRA}|Restored|Encore|Redux|[234]in1)`,
].join('|');

const ANYWHERE = new RegExp(`(?<![\\p{L}\\d])(?:${EDITION})(?![\\p{L}\\d])`, 'iu');
const AT_END = new RegExp(`[-_. (\\[](${EDITION})[-_. )\\]]{0,3}$`, 'iu');

const readable = (edition: string) => edition.replace(/[._]/g, ' ');

export function parseEdition(text: string): string | undefined {
  const edition = ANYWHERE.exec(text)?.[0];
  return edition === undefined ? undefined : readable(edition);
}

/** Splits an edition off the end of a title: "Movie.Extended" before "2011". */
export function splitEdition(title: string): { title: string; edition?: string } {
  const match = AT_END.exec(title);
  if (match?.[1] === undefined || match.index === 0) return { title };
  return { title: title.slice(0, match.index), edition: readable(match[1]) };
}
