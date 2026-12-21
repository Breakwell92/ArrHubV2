import type { LanguageCode } from '@arrhub/contracts';

/** The language without its region or script, so `en-US` counts as `en`. */
export const baseLanguage = (code: string): string => (code.split('-')[0] ?? code).toLowerCase();

export const hasLanguage = (codes: readonly LanguageCode[], wanted: string): boolean =>
  codes.some((code) => baseLanguage(code) === baseLanguage(wanted));

/** Whether two lists name the same languages, ignoring order and regions. */
export const sameLanguages = (a: readonly LanguageCode[], b: readonly LanguageCode[]): boolean => {
  const left = new Set(a.map(baseLanguage));
  const right = new Set(b.map(baseLanguage));
  return left.size === right.size && [...left].every((code) => right.has(code));
};
