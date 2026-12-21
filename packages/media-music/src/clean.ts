/** Words to compare names by: no accents, case or punctuation, and "&" as "and". */
export const musicWords = (text: string): string[] =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&|\+/g, ' and ')
    .replace(/['’`´]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** A name as compared: its words, without a leading "the", as in "Beatles, The". */
export const cleanName = (text: string): string => {
  const words = musicWords(text);
  return (words[0] === 'the' && words.length > 1 ? words.slice(1) : words).join(' ');
};

/** The name without its bracketed parts, as "OK Computer (Remastered)" is OK Computer. */
export const withoutBrackets = (text: string): string =>
  text.replace(/\s*[([{][^()[\]{}]*[)\]}]/g, ' ').trim();

/** Whether two names are the same, with or without their bracketed parts. */
export const sameName = (left: string, right: string): boolean => {
  const sides = (text: string) =>
    new Set([cleanName(text), cleanName(withoutBrackets(text))].filter(Boolean));
  const wanted = sides(right);
  return [...sides(left)].some((name) => wanted.has(name));
};

/** Whether `words` holds `sequence` with nothing between its words, and where it ends. */
export const findSequence = (
  words: readonly string[],
  sequence: readonly string[],
): number | undefined => {
  if (sequence.length === 0) return undefined;
  for (let start = 0; start + sequence.length <= words.length; start += 1) {
    if (sequence.every((word, index) => words[start + index] === word)) {
      return start + sequence.length;
    }
  }
  return undefined;
};
