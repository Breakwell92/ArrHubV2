import type { MetadataTitle } from '@arrhub/contracts';
import { interleave, unique } from '../metadata-result.js';

/** What the providers are asked for: the query without a year at its end, and that year. */
export interface SearchText {
  /** The whole query, as typed. */
  query: string;
  text: string;
  year?: number;
}

/** Lower case, without accents or punctuation, so "Amélie!" matches "amelie". */
const normalise = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Takes a year off the end, as in "Dune 2021" or "Dune (2021)". A number too far ahead stays part
 * of the name, as in "Blade Runner 2049".
 */
export const splitYear = (query: string, now = new Date()): SearchText => {
  const whole = query.trim();
  const match = /^(.+?)[\s,]+\(?((?:18|19|20)\d{2})\)?$/.exec(whole);
  const year = Number(match?.[2]);
  if (!match?.[1] || year > now.getFullYear() + 5) return { query: whole, text: whole };
  return { query: whole, text: match[1].trim(), year };
};

/**
 * Best match first: an exact title, then the year asked for, then each provider's own order taken
 * in turn. A title two providers both give is kept once.
 */
export const rank = (search: SearchText, lists: readonly (readonly MetadataTitle[])[]) => {
  const wanted = new Set([normalise(search.query), normalise(search.text)]);
  const score = (title: MetadataTitle) => {
    const names = [title.title, title.originalTitle ?? '', ...title.alternativeTitles];
    const exact = names.some((name) => wanted.has(normalise(name))) ? 2 : 0;
    const year = search.year !== undefined && title.year === search.year ? 1 : 0;
    return exact + year;
  };
  return unique(interleave(lists))
    .map((title, order) => ({ title, order, score: score(title) }))
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .map(({ title }) => title);
};
