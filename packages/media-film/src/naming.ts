// Ported from FileNameBuilder.cs and NamingConfig.cs in Radarr (src/NzbDrone.Core/Organizer), at
// commit 83f439c. Copyright the Radarr contributors, GPL-3.0.
// Media info tokens are left out: they need the file read, which happens after import.
import type { NamingRequest } from '@arrhub/contracts';

export interface FilmNaming {
  folder: string;
  file: string;
}

/** Radarr's defaults, with its Smart colon replacement and illegal characters replaced. */
export const defaultFilmNaming: FilmNaming = {
  folder: '{Movie Title} ({Release Year})',
  file: '{Movie Title} ({Release Year}) {Quality Full}',
};

interface Token {
  tag: string;
  prefix: string;
  separator: string;
  suffix: string;
  token: string;
  customFormat: string;
}

// Radarr's TitleRegex. .NET lets two groups share the name `prefix` and keeps the inner one.
const TOKEN =
  /(?<tag>\{[-{ ._[(]*(?:imdb(?:id)?-|edition-))?\{(?<prefix>[-{ ._[(]*)(?<token>[a-z0-9]+(?:(?<separator>[- ._]+)[a-z0-9]+)?)(?::(?<customFormat>[ ,a-z0-9|+-]+(?<![- ])))?(?<suffix>[-} ._)\]]*)\}/gi;
const REPEATED_SEPARATORS = /([- ._])\1+/g;
const TRAILING_SEPARATORS = /[- ._]+$/;
const TITLE_PREFIX = /^(The|An|A) (.*?)((?: *\([^)]+\))*)$/i;
const SCENIFY_REMOVE =
  /(?<=\s)[,<>/\\;:'"|`’~!?@$%^*\-_=](?=\s)|['`’:?,](?=(?:(?:s|m|t|ve|ll|d|re)\s)|\s|$)|[()[\]{}]/gi;
const BAD = ['\\', '/', '<', '>', '?', '*', '|', '"'];
const GOOD = ['+', '+', '', '', '!', '-', '', ''];
const ELLIPSIS = '{ellipsis}';

// Beyond Radarr, so a name works on Windows and Linux alike.
// eslint-disable-next-line no-control-regex -- control characters are what it removes
const CONTROL = /[\u0000-\u001f\u007f]/g;
const STILL_BAD = /[<>:"/\\|?*]/g;
const RESERVED = /^(?:aux|com[1-9]|con|lpt[1-9]|nul|prn)(?=\.|$)/i;
const MAX_BYTES = 255;

type Values = Record<string, (token: Token) => string>;

const keyOf = (token: string) => token.replace(/[^a-z0-9]/gi, '').toLowerCase();
const removeDiacritics = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');

/** Radarr's CleanTitle: a title as a scene release would write it. */
export const cleanTitle = (title: string): string =>
  removeDiacritics(title.replace(/&/g, 'and').replace(/\//g, ' ').replace(SCENIFY_REMOVE, ''));

/** "The Matrix (1999)" becomes "Matrix, The (1999)". */
export const titleThe = (title: string): string => title.replace(TITLE_PREFIX, '$2, $1$3');

const cleanTitleThe = (title: string): string => {
  const match = TITLE_PREFIX.exec(title);
  if (!match) return cleanTitle(title);
  const [, article = '', rest = '', brackets = ''] = match;
  return `${cleanTitle(rest).trim()}, ${article}${cleanTitle(brackets)}`;
};

const firstCharacter = (title: string): string => {
  const letter = /[\p{L}\p{N}]/u.exec(title.slice(0, 2))?.[0];
  return letter === undefined ? '_' : removeDiacritics(letter.toUpperCase()).charAt(0);
};

/** Radarr's CleanFileName with the Smart colon replacement. */
const cleanFileName = (name: string): string => {
  let result = name.replace(/: /g, ' - ').replace(/:/g, '-');
  BAD.forEach((character, index) => {
    result = result.split(character).join(GOOD[index] ?? '');
  });
  return result.replace(/^[ .]+/, '').replace(/ +$/, '');
};

/** Cuts to `{Movie Title:30}` characters, or the last 30 for `:-30`. */
const truncate = (text: string, customFormat: string): string => {
  const max = Number.parseInt(customFormat, 10);
  if (!Number.isInteger(max) || max === 0 || text.length <= Math.abs(max)) return text;
  if (max < 0) {
    return `${ELLIPSIS}${text.slice(text.length - (Math.abs(max) - 3)).replace(/^[ .]+/, '')}`;
  }
  return `${text.slice(0, max - 3).replace(/[ .]+$/, '')}${ELLIPSIS}`;
};

/** Radarr's edition casing: "Directors Cut", "4k IMAX", "25th Anniversary". */
const editionTags = (edition: string): string =>
  edition
    .toLowerCase()
    .replace(
      /(^|[^\p{L}\p{N}'])(\p{L})/gu,
      (_, before: string, letter: string) => before + letter.toUpperCase(),
    )
    .replace(/\b\d{1,3}(?:st|th|rd|nd|mm)\b/gi, (match) => match.toLowerCase())
    .replace(/\b(?:IMAX|3D|SDR|HDR|DV)\b/gi, (match) => match.toUpperCase());

const valuesFor = ({ item, release, file }: NamingRequest, multipleTokens: boolean): Values => {
  const { title, originalTitle = '', year, externalIds } = item.title;
  const quality = release.quality ?? '';
  const proper = release.proper || release.repack ? 'Proper' : '';
  const fileName = (file.path.split('/').at(-1) ?? '').replace(/\.[^.]+$/, '');
  const values: Values = {
    'Movie Title': (m) => truncate(title, m.customFormat),
    'Movie CleanTitle': (m) => truncate(cleanTitle(title), m.customFormat),
    'Movie TitleThe': (m) => truncate(titleThe(title), m.customFormat),
    'Movie CleanTitleThe': (m) => truncate(cleanTitleThe(title), m.customFormat),
    'Movie TitleFirstCharacter': () => firstCharacter(titleThe(title)),
    'Movie OriginalTitle': (m) => truncate(originalTitle, m.customFormat),
    'Movie CleanOriginalTitle': (m) => truncate(cleanTitle(originalTitle), m.customFormat),
    'Release Year': () => (year === undefined ? '' : String(year)),
    ImdbId: () => externalIds.imdb ?? '',
    TmdbId: () => externalIds.tmdb ?? '',
    'Quality Full': () => (quality === '' ? '' : `${quality} ${proper}`),
    'Quality Title': () => quality,
    'Quality Proper': () => (quality === '' ? '' : proper),
    'Original Title': () => cleanFileName(release.rawTitle),
    'Original Filename': () => (multipleTokens ? '' : fileName),
    'Release Group': (m) =>
      release.releaseGroup === undefined
        ? m.prefix === '' && m.suffix === ''
          ? 'ArrHub'
          : ''
        : truncate(release.releaseGroup, m.customFormat),
    'Edition Tags': (m) =>
      release.edition === undefined ? '' : truncate(editionTags(release.edition), m.customFormat),
  };
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [keyOf(key), value]));
};

const replaceTokens = (pattern: string, values: Values): string =>
  pattern.replace(TOKEN, (...args) => {
    const groups = args.at(-1) as Record<string, string | undefined>;
    const m: Token = {
      tag: groups.tag ?? '',
      prefix: groups.prefix ?? '',
      separator: groups.separator ?? '',
      suffix: groups.suffix ?? '',
      token: groups.token ?? '',
      customFormat: groups.customFormat ?? '',
    };
    let text = (values[keyOf(m.token)]?.(m) ?? '').trim();
    const letters = m.token.replace(/[^a-z]/gi, '');
    if (letters === letters.toLowerCase()) text = text.toLowerCase();
    else if (letters === letters.toUpperCase()) text = text.toUpperCase();
    if (m.separator.trim() !== '') text = text.replace(/ /g, m.separator);
    text = cleanFileName(text);
    return text.trim() === '' ? '' : m.tag + m.prefix + text + m.suffix;
  });

const encoder = new TextEncoder();
const utf8Length = (text: string) => encoder.encode(text).length;

const segmenter = new Intl.Segmenter();

/** Keeps whole characters, accents and all, while the name fits in `bytes`. */
const fitBytes = (text: string, bytes: number): string => {
  if (utf8Length(text) <= bytes) return text;
  let result = '';
  for (const { segment } of segmenter.segment(text)) {
    if (utf8Length(result + segment) > bytes) break;
    result += segment;
  }
  return result;
};

/** Makes one folder or file name safe on Windows and Linux. `extension` includes its dot. */
const safeName = (name: string, extension = ''): string => {
  let result = name.replace(CONTROL, '').replace(STILL_BAD, '');
  result = result.replace(RESERVED, (device) => `${device}_`);
  result = fitBytes(result, MAX_BYTES - utf8Length(extension));
  // Windows drops trailing dots and spaces, and a leading dot hides a file on Linux.
  return result.replace(/^[ .]+/, '').replace(/[ .]+$/, '');
};

const components = (pattern: string) => pattern.split(/[\\/]/).filter(Boolean);

/** The film's folder alone, such as `The Matrix (1999)`. */
export function buildFilmFolder(
  request: NamingRequest,
  naming: FilmNaming = defaultFilmNaming,
): string {
  const fileTokens = naming.file.match(TOKEN)?.length ?? 0;
  const values = valuesFor(request, fileTokens > 1);
  const fallback = safeName(cleanFileName(request.item.title.title)) || 'Film';
  const folders = components(naming.folder)
    .map((part) => {
      const name = replaceTokens(part, values)
        .replace(REPEATED_SEPARATORS, '$1')
        .replace(/^[ .]+|[ .]+$/g, '')
        .replaceAll(ELLIPSIS, '...');
      return safeName(name);
    })
    .filter(Boolean);
  return folders.length > 0 ? folders.join('/') : fallback;
}

/**
 * Where an imported film goes inside its root folder, with `/` between folders, such as
 * `The Matrix (1999)/The Matrix (1999) Bluray-1080p.mkv`.
 */
export function buildFilmPath(
  request: NamingRequest,
  naming: FilmNaming = defaultFilmNaming,
): string {
  const fileTokens = naming.file.match(TOKEN)?.length ?? 0;
  const values = valuesFor(request, fileTokens > 1);
  const fallback = safeName(cleanFileName(request.item.title.title)) || 'Film';

  const extension = /\.[a-z0-9]{1,10}$/i.exec(request.file.path)?.[0].toLowerCase() ?? '';
  const fileParts = components(naming.file).map((part) =>
    replaceTokens(part, values)
      .trim()
      .replace(REPEATED_SEPARATORS, '$1')
      .replace(TRAILING_SEPARATORS, '')
      .replaceAll(ELLIPSIS, '...'),
  );
  const last = fileParts.pop() ?? '';
  const subfolders = fileParts.map((part) => safeName(part)).filter(Boolean);
  const fileName = safeName(last, extension) || fallback;

  return [buildFilmFolder(request, naming), ...subfolders, fileName + extension].join('/');
}
