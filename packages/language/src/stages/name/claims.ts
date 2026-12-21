/** What a word in a release name says about languages without naming one. */
export type NameClaim =
  'dual_audio' | 'multi_audio' | 'dubbed' | 'original_audio' | 'subbed' | 'multi_subs';

// First match wins, so subtitle words come before the audio words they contain.
const patterns: readonly (readonly [NameClaim, RegExp])[] = [
  ['multi_subs', /^(?:multi(?:ple)?[-_. ]?sub(?:s|titles?)?|msubs?)$/i],
  ['original_audio', /^(?:orig(?:inal)?|vostfr|subfrench)$/i],
  // Case matters: VO, OV, OmU and OmeU are French and German labels for the original.
  ['original_audio', /^(?:VO|OV|OmU|OmeU)$/],
  ['subbed', /sub|translated|napisy/i],
  ['dual_audio', /^dual(?:[-_. ]{0,2}audio)?$/i],
  // The parser gives DL and ML only in German names.
  ['dual_audio', /^DL$/i],
  ['multi_audio', /^(?:multi(?:lang(?:uage)?|[-_. ]?audio)?|ML)$/i],
  ['dubbed', /dub|^(?:dublado|lek|lektor|mvo|dvo|avo)$/i],
  // German "Deutsche Fassung", and RuTor's kinds of Russian translation track: "D, P, L1".
  ['dubbed', /^(?:DF|[DPLA]\d?(?:\s?,\s?[DPLA]\d?)*)$/],
];

export function readClaim(token: string): NameClaim | undefined {
  return patterns.find(([, pattern]) => pattern.test(token))?.[0];
}

/** The claims in the parser's language tokens. */
export function readClaims(tokens: readonly string[]): Set<NameClaim> {
  return new Set(tokens.flatMap((token) => readClaim(token) ?? []));
}
