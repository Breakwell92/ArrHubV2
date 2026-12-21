// Takes keys and disk paths out of text before it goes to a model. It works on the text, because
// the client can't know where each part of a prompt came from.

const redacted = '[redacted]';

// The whole link: a tracker or magnet link can hold a passkey anywhere in it.
const magnet = /\bmagnet:\?[^\s"'<>]*/gi;
const link = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const secretParam =
  /\b(api[_-]?key|apikey|passkey|pass[_-]?key|access[_-]?token|token|auth|secret|password|passwd|pwd|sig|signature|key|torrent_pass|authkey|rsskey)=[^&\s"'<>]+/gi;
// Long hex strings, as passkeys and hashes are. Release names never have one.
const hex = /\b[a-f0-9]{24,}\b/gi;
// Key formats with a known prefix, such as sk-... and sk-ant-...
const prefixedKey = /\b(sk|pk|rk)-[a-z0-9_-]{16,}/gi;
// The folders of a path. The file name after the last separator is kept.
const windowsFolders =
  /(?:\b[a-z]:|\\\\[^\\/\s"'<>]+)[\\/](?:[^\s\\/"'<>|:*?][^\\/\r\n"'<>|:*?]*[\\/])*/gi;
const posixFolders = /(?<![\w.:/~-])\/(?:[^\s/"'<>][^/\r\n"'<>]*\/)+/g;
const homeFolders = /(?<![\w.:/])~\/(?:[^\s/"'<>][^/\r\n"'<>]*\/)*/g;

/** Keeps a link's scheme and host, which say what it was without what it unlocks. */
const shortLink = (url: string): string => {
  try {
    const { protocol, hostname } = new URL(url);
    return hostname ? `${protocol}//${hostname}/${redacted}` : redacted;
  } catch {
    return redacted;
  }
};

/**
 * Removes what must never reach a model: keys and passkeys (in links, `apikey=` and the like, and
 * any of `secrets`), magnet and tracker links, and the folders of absolute Windows and POSIX
 * paths. A file name on its own is kept.
 */
export const scrubText = (text: string, secrets: readonly string[] = []): string => {
  let result = text;
  for (const secret of secrets) {
    if (secret.length >= 4) result = result.split(secret).join(redacted);
  }
  return result
    .replace(magnet, '[magnet link]')
    .replace(link, shortLink)
    .replace(secretParam, (_match, name: string) => `${name}=${redacted}`)
    .replace(prefixedKey, redacted)
    .replace(hex, redacted)
    .replace(windowsFolders, '')
    .replace(homeFolders, '')
    .replace(posixFolders, '');
};
