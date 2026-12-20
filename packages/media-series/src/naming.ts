// Ported from FileNameBuilder.cs and NamingConfig.cs in Sonarr (src/NzbDrone.Core/Organizer),
// develop branch. Copyright the Sonarr contributors, GPL-3.0.
// Media info and custom format tokens are left out: they need the file read, after import.
import type { Episode, NamingRequest } from '@arrhub/contracts';

/** How a file holding several episodes is numbered, as Sonarr names the choices. */
export type MultiEpisodeStyle =
  | 'extend' // S01E01-02-03
  | 'duplicate' // S01E01.S01E02
  | 'repeat' // S01E01E02E03
  | 'scene' // S01E01-E02-E03
  | 'range' // S01E01-03
  | 'prefixedRange'; // S01E01-E03

/** Which file format to use. Daily needs air dates and anime absolute numbers, or it falls back. */
export type EpisodeFormat = 'standard' | 'daily' | 'anime';

export interface SeriesNaming {
  seriesFolder: string;
  seasonFolder: string;
  specialsFolder: string;
  standard: string;
  daily: string;
  anime: string;
  multiEpisodeStyle: MultiEpisodeStyle;
  /** Files go in a folder per season. */
  seasonFolders: boolean;
}

/** Sonarr's defaults, with its Smart colon replacement and illegal characters replaced. */
export const defaultSeriesNaming: SeriesNaming = {
  seriesFolder: '{Series Title}',
  seasonFolder: 'Season {season}',
  specialsFolder: 'Specials',
  standard: '{Series Title} - S{season:00}E{episode:00} - {Episode Title} {Quality Full}',
  daily: '{Series Title} - {Air-Date} - {Episode Title} {Quality Full}',
  anime: '{Series Title} - S{season:00}E{episode:00} - {Episode Title} {Quality Full}',
  multiEpisodeStyle: 'prefixedRange',
  seasonFolders: true,
};

interface Token {
  tag: string;
  prefix: string;
  separator: string;
  suffix: string;
  token: string;
  customFormat: string;
}

// Sonarr's TitleRegex, with a tag such as {tvdb-{TvdbId}} kept around the value.
const TOKEN =
  /(?<tag>\{[-{ ._[(]*(?:imdb|tvdb|tmdb|tvmaze)(?:id)?-)?\{(?<prefix>[-{ ._[(]*)(?<token>[a-z0-9]+(?:(?<separator>[- ._]+)[a-z0-9]+)?)(?::(?<customFormat>[ ,a-z0-9|+-]+(?<![- ])))?(?<suffix>[-} ._)\]]*)\}/gi;
const EPISODE = /\{episode(?::0+)?\}/gi;
const SEASON = /\{season(?::0+)?\}/gi;
const ABSOLUTE = /\{absolute(?::0+)?\}/gi;
// .NET allows two groups named separator. Here they are separator and after.
const SEASON_EPISODE_PATTERN =
  /(?<separator>(?<=\})[- ._]+?)?(?<seasonEpisode>s?\{season(?::0+)?\}(?<episodeSeparator>[- ._]?[ex])(?<episode>\{episode(?::0+)?\}))(?<after>[- ._]+?(?=\{))?/gi;
const ABSOLUTE_PATTERN =
  /(?<separator>(?<=\})[- ._]+?)?(?<absolute>\{absolute(?::0+)?\})(?<after>[- ._]+?(?=\{))?/gi;
const MULTI_PART_CLEANUP = /(?::?\s?(?:\(\d+\)|(?:Part|Pt\.?)\s?\d+))$/i;
const REPEATED_SEPARATORS = /([- ._])\1+/g;
const TRAILING_SEPARATORS = /[- ._]+$/;
const TITLE_PREFIX = /^(The|An|A) (.*?)((?: *\([^)]+\))*)$/i;
const YEAR = /\(\d{4}\)$/;
const SCENIFY_REMOVE =
  /(?<=\s)[,<>/\\;:'"|`’~!?@$%^*\-_=](?=\s)|['`’:?,](?=(?:(?:s|m|t|ve|ll|d|re)\s)|\s|$)|[()[\]{}]/gi;
const BAD = ['\\', '/', '<', '>', '?', '*', '|', '"'];
const GOOD = ['+', '+', '', '', '!', '-', '', ''];
const ELLIPSIS = '{ellipsis}';

// Beyond Sonarr, so a name works on Windows and Linux alike.
// eslint-disable-next-line no-control-regex -- control characters are what it removes
const CONTROL = /[\u0000-\u001f\u007f]/g;
const STILL_BAD = /[<>:"/\\|?*]/g;
const RESERVED = /^(?:aux|com[1-9]|con|lpt[1-9]|nul|prn)(?=\.|$)/i;
const MAX_BYTES = 255;

type Values = Record<string, (token: Token) => string>;

const keyOf = (token: string) => token.replace(/[^a-z0-9]/gi, '').toLowerCase();
const removeDiacritics = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');

/** Sonarr's CleanTitle: a title as a scene release would write it. */
export const cleanTitle = (title: string): string =>
  removeDiacritics(title.replace(/&/g, 'and').replace(/\//g, ' ').replace(SCENIFY_REMOVE, ''));

/** "The Office (US)" becomes "Office, The (US)". */
export const titleThe = (title: string): string => title.replace(TITLE_PREFIX, '$2, $1$3');

const cleanTitleThe = (title: string): string => {
  const match = TITLE_PREFIX.exec(title);
  if (!match) return cleanTitle(title);
  const [, article = '', rest = '', brackets = ''] = match;
  return `${cleanTitle(rest).trim()}, ${article}${cleanTitle(brackets)}`;
};

const titleYear = (title: string, year: number | undefined) =>
  year === undefined || YEAR.test(title) ? title : `${title} (${String(year)})`;
const withoutYear = (title: string) => title.replace(YEAR, '').trim();

const firstCharacter = (title: string): string => {
  const letter = /[\p{L}\p{N}]/u.exec(title.slice(0, 2))?.[0];
  return letter === undefined ? '_' : removeDiacritics(letter.toUpperCase()).charAt(0);
};

/** Sonarr's CleanFileName with the Smart colon replacement. */
const cleanFileName = (name: string): string => {
  let result = name.replace(/: /g, ' - ').replace(/:/g, '-');
  BAD.forEach((character, index) => {
    result = result.split(character).join(GOOD[index] ?? '');
  });
  return result.replace(/^[ .]+/, '').replace(/ +$/, '');
};

/** Cuts to `{Series Title:30}` characters, or the last 30 for `:-30`. */
const truncate = (text: string, customFormat: string): string => {
  const max = Number.parseInt(customFormat, 10);
  if (!Number.isInteger(max) || max === 0 || text.length <= Math.abs(max)) return text;
  if (max < 0) {
    return `${ELLIPSIS}${text.slice(text.length - (Math.abs(max) - 3)).replace(/^[ .]+/, '')}`;
  }
  return `${text.slice(0, max - 3).replace(/[ .]+$/, '')}${ELLIPSIS}`;
};

/** `{episode:00}` with 7 gives 07. */
const number = (token: string, value: number) => {
  const width = /:(0+)\}$/.exec(token)?.[1]?.length ?? 1;
  return String(value).padStart(width, '0');
};

const encoder = new TextEncoder();
const utf8Length = (text: string) => encoder.encode(text).length;

/** Sonarr's GetEpisodeTitles: "(1)" and "Part 1" go when a file holds several episodes. */
const episodeTitles = (episodes: readonly Episode[]): string[] => {
  const raw = episodes.map(({ title = '' }) => title.replace(/[ .?]+$/, ''));
  if (raw.length === 1) return raw;
  const cleaned = [...new Set(raw.map((title) => title.replace(MULTI_PART_CLEANUP, '').trim()))];
  return cleaned.every((title) => title === '') ? [...new Set(raw)] : cleaned;
};

/** Sonarr's GetEpisodeTitle: all titles, else first and last, else the first, cut to fit. */
const joinTitles = (titles: readonly string[], separator: string, max: number): string => {
  const joined = titles.filter(Boolean).join(` ${separator} `);
  if (utf8Length(joined) <= max) return joined;
  const first = titles[0] ?? '';
  const last = titles.at(-1) ?? '';
  if (titles.length >= 2 && utf8Length(first) + utf8Length(last) + 7 <= max) {
    return `${first.replace(/[ .]+$/, '')} ${separator} ${ELLIPSIS} ${separator} ${last}`;
  }
  if (titles.length > 1 && utf8Length(first) + 3 <= max)
    return `${first.replace(/[ .]+$/, '')}${ELLIPSIS}`;
  if (titles.length === 1 && utf8Length(first) <= max) return first;
  return max <= 3 ? '' : `${fitBytes(first, max - 3).replace(/[ .]+$/, '')}${ELLIPSIS}`;
};

/** Each season-and-episode pattern as numbers, per Sonarr's AddSeasonEpisodeNumberingTokens. */
const numberSeasonEpisodes = (
  pattern: string,
  episodes: readonly Episode[],
  style: MultiEpisodeStyle,
  values: Values,
): string => {
  const first = episodes[0];
  if (first === undefined) return pattern;
  const formats = new Map<
    string,
    { separator: string; episodeSeparator: string; episode: string }
  >();
  for (const match of pattern.matchAll(SEASON_EPISODE_PATTERN)) {
    const groups = match.groups ?? {};
    const seasonEpisode = groups.seasonEpisode ?? '';
    if (formats.has(seasonEpisode)) continue;
    formats.set(seasonEpisode, {
      separator: groups.after ?? groups.separator ?? '',
      episodeSeparator: groups.episodeSeparator ?? '',
      episode: groups.episode ?? '',
    });
  }
  let result = pattern;
  let index = 1;
  for (const [seasonEpisode, format] of formats) {
    const range = style === 'range' || style === 'prefixedRange';
    const numbered = range && episodes.length > 1 ? [first, episodes.at(-1) ?? first] : episodes;
    const next = {
      extend: `-${format.episode}`,
      duplicate: format.separator + seasonEpisode,
      repeat: format.episodeSeparator + format.episode,
      scene: `-${format.episodeSeparator}${format.episode}`,
      range: `-${format.episode}`,
      prefixedRange: `-${format.episodeSeparator}${format.episode}`,
    }[style];
    const text = numbered
      .map((episode, position) =>
        (position === 0 ? seasonEpisode : next)
          .replace(EPISODE, (token) => number(token, episode.episodeNumber))
          .replace(SEASON, (token) => number(token, episode.seasonNumber)),
      )
      .join('');
    const token = `{Season Episode${String(index++)}}`;
    result = result.split(seasonEpisode).join(token);
    values[keyOf(token)] = () => text;
  }
  return result;
};

/** Absolute numbers, per Sonarr's AddAbsoluteNumberingTokens. */
const numberAbsolute = (
  pattern: string,
  episodes: readonly Episode[],
  style: MultiEpisodeStyle,
  values: Values,
): string => {
  const numbers = episodes.map(({ absoluteNumber }) => absoluteNumber);
  if (numbers.length === 0 || numbers.some((value) => value === undefined)) {
    return pattern.replace(ABSOLUTE_PATTERN, '');
  }
  let result = pattern;
  let index = 1;
  const seen = new Set<string>();
  for (const match of pattern.matchAll(ABSOLUTE_PATTERN)) {
    const absolute = match.groups?.absolute ?? '';
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    const separator = match.groups?.after ?? match.groups?.separator ?? '';
    const range = style === 'range' || style === 'prefixedRange';
    const used = range && numbers.length > 1 ? [numbers[0], numbers.at(-1)] : numbers;
    const next =
      style === 'duplicate'
        ? separator + absolute
        : style === 'repeat'
          ? (separator.trim() || '-') + absolute
          : `-${absolute}`;
    const text = used
      .map((value, position) =>
        (position === 0 ? absolute : next).replace(ABSOLUTE, (token) => number(token, value ?? 0)),
      )
      .join('');
    const token = `{Absolute Pattern${String(index++)}}`;
    result = result.split(absolute).join(token);
    values[keyOf(token)] = () => text;
  }
  return result;
};

const seriesValues = ({ item }: Pick<NamingRequest, 'item'>): Values => {
  const { title, year, externalIds } = item.title;
  const values: Values = {
    'Series Title': (m) => truncate(title, m.customFormat),
    'Series CleanTitle': (m) => truncate(cleanTitle(title), m.customFormat),
    'Series TitleYear': (m) => truncate(titleYear(title, year), m.customFormat),
    'Series CleanTitleYear': (m) => truncate(cleanTitle(titleYear(title, year)), m.customFormat),
    'Series TitleWithoutYear': (m) => truncate(withoutYear(title), m.customFormat),
    'Series CleanTitleWithoutYear': (m) => truncate(cleanTitle(withoutYear(title)), m.customFormat),
    'Series TitleThe': (m) => truncate(titleThe(title), m.customFormat),
    'Series CleanTitleThe': (m) => truncate(cleanTitleThe(title), m.customFormat),
    'Series TitleTheYear': (m) => truncate(titleYear(titleThe(title), year), m.customFormat),
    'Series CleanTitleTheYear': (m) =>
      truncate(titleYear(cleanTitleThe(title), year), m.customFormat),
    'Series TitleTheWithoutYear': (m) => truncate(titleThe(withoutYear(title)), m.customFormat),
    'Series CleanTitleTheWithoutYear': (m) =>
      truncate(cleanTitleThe(withoutYear(title)), m.customFormat),
    'Series TitleFirstCharacter': () => firstCharacter(titleThe(title)),
    'Series Year': () => (year === undefined ? '' : String(year)),
    ImdbId: () => externalIds.imdb ?? '',
    TvdbId: () => externalIds.tvdb ?? '',
    TmdbId: () => externalIds.tmdb ?? '',
  };
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [keyOf(key), value]));
};

const fileValues = (
  { release, file, episodes }: NamingRequest,
  multipleTokens: boolean,
  titleBudget: number,
): Values => {
  const quality = release.quality ?? '';
  const proper = release.proper || release.repack ? 'Proper' : '';
  const fileName = (file.path.split('/').at(-1) ?? '').replace(/\.[^.]+$/, '');
  const titles = episodeTitles(episodes);
  const budget = (m: Token) => {
    const max = Number.parseInt(m.customFormat, 10);
    return Number.isInteger(max) && max > 0 ? Math.min(max, titleBudget) : titleBudget;
  };
  const airDate = episodes[0]?.airDate;
  const values: Values = {
    'Episode Title': (m) => joinTitles(titles, '+', budget(m)),
    'Episode CleanTitle': (m) => joinTitles(titles.map(cleanTitle), 'and', budget(m)),
    'Air Date': () => (airDate === undefined ? 'Unknown' : airDate.replace(/-/g, ' ')),
    Season: (m) => number(`:${m.customFormat}}`, episodes[0]?.seasonNumber ?? 0),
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

const folderName = (pattern: string, values: Values) =>
  safeName(
    replaceTokens(pattern, values)
      .replace(REPEATED_SEPARATORS, '$1')
      .replace(/^[ .]+|[- ._]+$/g, '')
      .replaceAll(ELLIPSIS, '...'),
  );

/** The format to use: daily needs every air date, anime every absolute number when it uses them. */
const formatFor = (
  naming: SeriesNaming,
  format: EpisodeFormat,
  episodes: readonly Episode[],
): string => {
  if (format === 'daily' && episodes.every((episode) => episode.airDate !== undefined)) {
    if ((episodes[0]?.seasonNumber ?? 0) > 0) return naming.daily;
  }
  if (format === 'anime') {
    const needsAbsolute = /\{absolute/i.test(naming.anime);
    if (!needsAbsolute || episodes.every((episode) => episode.absoluteNumber !== undefined)) {
      return naming.anime;
    }
  }
  return naming.standard;
};

/** The series folder alone, such as `The Office (US)`. */
export function buildSeriesFolder(
  request: Pick<NamingRequest, 'item'>,
  naming: SeriesNaming = defaultSeriesNaming,
): string {
  const values = seriesValues(request);
  const fallback = safeName(cleanFileName(request.item.title.title)) || 'Series';
  const folders = components(naming.seriesFolder)
    .map((part) => folderName(part, values))
    .filter(Boolean);
  return folders.length > 0 ? folders.join('/') : fallback;
}

/** The season folder, such as `Season 1` or `Specials`. */
export function buildSeasonFolder(
  seasonNumber: number,
  naming: SeriesNaming = defaultSeriesNaming,
): string {
  const pattern = seasonNumber === 0 ? naming.specialsFolder : naming.seasonFolder;
  const values: Values = { season: (m) => number(`:${m.customFormat}}`, seasonNumber) };
  return components(pattern.replace(SEASON, (token) => number(token, seasonNumber)))
    .map((part) => folderName(part, values))
    .filter(Boolean)
    .join('/');
}

/**
 * Where an imported episode file goes inside its root folder, with `/` between folders, such as
 * `Severance/Season 2/Severance - S02E05 - Trojan's Horse WEBDL-1080p.mkv`.
 */
export function buildSeriesPath(
  request: NamingRequest,
  naming: SeriesNaming = defaultSeriesNaming,
  format: EpisodeFormat = 'standard',
): string {
  const episodes = request.episodes.toSorted(
    (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber,
  );
  const sorted = { ...request, episodes };
  const seriesFolder = buildSeriesFolder(sorted, naming);
  const seasonNumber = episodes[0]?.seasonNumber;
  const seasonFolder =
    naming.seasonFolders && seasonNumber !== undefined
      ? buildSeasonFolder(seasonNumber, naming)
      : '';

  const extension = /\.[a-z0-9]{1,10}$/i.exec(request.file.path)?.[0].toLowerCase() ?? '';
  const fileName = (request.file.path.split('/').at(-1) ?? '').slice(
    0,
    -extension.length || undefined,
  );
  const fallback = safeName(cleanFileName(fileName), extension) || 'Episode';

  const values: Values = { ...seriesValues(sorted) };
  let pattern = formatFor(naming, format, episodes);
  pattern = numberSeasonEpisodes(pattern, episodes, naming.multiEpisodeStyle, values);
  pattern = numberAbsolute(pattern, episodes, naming.multiEpisodeStyle, values);
  pattern = pattern.replace(EPISODE, (token) => number(token, episodes[0]?.episodeNumber ?? 0));

  const build = (titleBudget: number) => {
    const fileTokens = pattern.match(TOKEN)?.length ?? 0;
    const all = { ...values, ...fileValues(sorted, fileTokens > 1, titleBudget) };
    const parts = components(pattern).map((part) =>
      replaceTokens(part, all)
        .trim()
        .replace(REPEATED_SEPARATORS, '$1')
        .replace(TRAILING_SEPARATORS, '')
        .replaceAll(ELLIPSIS, '...'),
    );
    const last = parts.pop() ?? '';
    return { subfolders: parts.map((part) => safeName(part)).filter(Boolean), last };
  };
  // Sonarr gives the episode titles what the rest of the name leaves, here less the separators.
  const without = build(0).last;
  const budget = Math.max(0, MAX_BYTES - utf8Length(extension) - utf8Length(without) - 3);
  const { subfolders, last } = episodes.length === 0 ? { subfolders: [], last: '' } : build(budget);
  const name = safeName(last, extension) || fallback;

  return [seriesFolder, seasonFolder, ...subfolders, name + extension].filter(Boolean).join('/');
}
