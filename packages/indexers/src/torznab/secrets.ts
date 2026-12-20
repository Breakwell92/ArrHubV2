// Names that trackers give a key in a link. `r` is the key in old Newznab RSS links.
const keyName = /^(?:r|pid|uk|.*(?:key|token|pass|passwd|password|auth|secret|signature))$/i;
// Most passkeys are 32 characters or more, and can be in the path.
const longToken = /[a-z0-9]{32,}/gi;
// Anything shorter, such as token=1, would match half of all text.
const shortestSecret = 6;

export const isKeyName = (name: string): boolean => keyName.test(name);

/** The keys in a URL that their names give away. */
export function secretsIn(url: string): string[] {
  if (!URL.canParse(url)) return [];
  const { searchParams, username, password } = new URL(url);
  const named = [...searchParams].filter(([name]) => isKeyName(name)).map(([, value]) => value);
  return [...named, decode(username), decode(password)].filter(
    ({ length }) => length >= shortestSecret,
  );
}

/** Every value the user's own indexer address holds, because any of them could be a key. */
export function secretsInAddress(url: URL): string[] {
  const values = [...url.searchParams.values(), decode(url.username), decode(url.password)];
  return values.filter(({ length }) => length >= shortestSecret);
}

/** Whether text holds one of these secrets, plain or percent-encoded. */
export function includesSecret(text: string, secrets: readonly string[]): boolean {
  const forms = [text, decode(text)].map((form) => form.toLowerCase());
  return secrets.some((secret) => forms.some((form) => form.includes(secret.toLowerCase())));
}

/** Whether text holds a known secret, or something that looks like one. */
export function mayHoldSecret(
  text: string,
  secrets: readonly string[],
  infoHash?: string,
): boolean {
  if (includesSecret(text, secrets) || secretsIn(text).length > 0) return true;
  const tokens = text.match(longToken) ?? [];
  return tokens.some((token) => /\d/.test(token) && token.toLowerCase() !== infoHash);
}

export function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
