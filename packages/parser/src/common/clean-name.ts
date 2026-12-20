// Ported from Parser.cs and ParserCommon.cs in Radarr and Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Radarr and Sonarr contributors, GPL-3.0.

// Names come from the internet. Real ones are far shorter, and a limit keeps every rule cheap.
const MAX_LENGTH = 1000;

const EXTENSION =
  /\.(?:mkv|mk3d|mp4|m4v|avi|wmv|ts|m2ts|mov|mpe?g|webm|ogm|divx|flv|vob|img|strm|nzb|torrent|rar|zip|7z|srt|ass|nfo)$/i;

const WEBSITE_PREFIX =
  /^(?:[[(]\s*)?(?:www\.)?[-a-z0-9]{1,256}\.(?:[a-z]{2,6}\.[a-z]{2,6}|xn--[a-z0-9-]{4,60}|[a-z]{2,20})\b(?:\s*[\])]|[ -]{2,8})[ -]*/i;
const WEBSITE_SUFFIX =
  /[[(]\s{0,4}(?:www\.)?[-a-z0-9]{1,64}\.(?:xn--[a-z0-9-]{4,60}|[a-z]{2,6})\s{0,4}[\])]$/i;
const SITE_TAG = /\s{0,4}\[(?:ettv|eztv(?:\.[a-z]{2})?|rartv|rarbg|cttv|publichd|tgx)\]$/i;
// Not websites, though they look like one: a group, and a channel layout.
const NOT_A_WEBSITE = /yts\.|\d\.\d/i;

const REVERSED = /(?:^|[-._ ])(?:p027|p0801|\d{2,3}E-?\d{2}S)(?=[-._ ])/;

// Random names, as posted to Usenet. Titles can be one long word, but have no digits in it.
const HASHED = [
  /^(?=[a-z]{0,40}\d)[0-9a-z]{24}/i,
  /^[A-Z]{11}\d{3}$/,
  /^[a-z]{12}\d{3}$/,
  /^Backup_\d{5,12}S\d{2}-\d{2}$/,
  /^\d{6}_\d{2}$/,
  /^(?:123|abc|b00bs)$/i,
  /^abc[-_. ]xyz/i,
];

/** The name without site tags and file extension. Undefined when it holds nothing to read. */
export function cleanName(rawName: string): string | undefined {
  let name = rawName
    .slice(0, MAX_LENGTH)
    .normalize('NFC')
    .replaceAll('【', '[')
    .replaceAll('】', ']')
    .trim()
    .replace(EXTENSION, '');
  if (!/[\p{L}\d]/u.test(name) || HASHED.some((pattern) => pattern.test(name))) return undefined;
  if (REVERSED.test(name)) name = Array.from(name).reverse().join('');

  const prefix = WEBSITE_PREFIX.exec(name)?.[0];
  if (prefix !== undefined && prefix.length < name.length && !NOT_A_WEBSITE.test(prefix)) {
    name = name.slice(prefix.length);
  }
  const suffix = WEBSITE_SUFFIX.exec(name)?.[0];
  if (suffix !== undefined && !NOT_A_WEBSITE.test(suffix)) name = name.slice(0, -suffix.length);
  return name.replace(SITE_TAG, '').trim();
}
