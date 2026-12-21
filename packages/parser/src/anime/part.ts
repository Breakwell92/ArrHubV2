// Written for ArrHub, not ported. Sonarr reads "Part N" only to mark a season pack as partial.

/** Where a name says which part or cour of a season it holds, and which one. */
export interface PartFound {
  part: number;
  start: number;
  end: number;
}

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };

// Part 2, Part.2, Part2, Cour 4, Parte 2, Part II, 2nd Cour, 2nd Part.
const PART =
  /(?<![\p{L}\d])(?:(?:Part|Parte|Cour)[-_. ]?(?<number>\d{1,2})(?!\d)|Part[-_. ](?<roman>I{1,3}|IV|VI?)(?![\p{L}\d])|(?<nth>\d{1,2})(?:st|nd|rd|th)[-_. ](?:Part|Cour)(?![\p{L}\d]))/iu;

/**
 * The first part or cour of a season that `text` names: "S3, Part 2", "(Cour 4)", "2nd Cour",
 * "Part II". Undefined when it names none, or part 0.
 */
export function findPart(text: string): PartFound | undefined {
  const match = PART.exec(text);
  if (match === null) return undefined;
  const { number, roman, nth } = match.groups ?? {};
  const part = roman === undefined ? Number(number ?? nth) : ROMAN[roman.toLowerCase()];
  if (part === undefined || !(part >= 1)) return undefined;
  return { part, start: match.index, end: match.index + match[0].length };
}

/**
 * The part a release name says it holds, read from the name without the notes after the numbers,
 * which name other things: "(Jujutsu Kaisen | The Culling Game Part 1)" names an arc.
 */
export function readPart(body: string, rest: number): number | undefined {
  // The words right after the numbers, up to the first note: ", Part 2 [BDRip]".
  const after = /^[^([|]*/.exec(body.slice(rest))?.[0] ?? '';
  return findPart(body.slice(0, rest) + after)?.part;
}
