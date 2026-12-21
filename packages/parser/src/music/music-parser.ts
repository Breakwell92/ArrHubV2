// Music release names: the scene's `Artist-Album-WEB-2020-GRP` and the trackers'
// `Artist - Album (2020) [FLAC 24-96]`. Written for ArrHub, as Lidarr reads names through
// MusicBrainz instead. Copyright the ArrHub contributors, GPL-3.0.
import type { AudioFormat, ParsedMusic, ParsedRelease, ReleaseParser } from '@arrhub/contracts';
import { cleanName } from '../common/clean-name.js';
import { unreadRelease } from '../common/release.js';
import { isLossless, musicQualityOf } from './quality.js';

/** A whole word or words: no letter or digit right before or after. */
const word = (body: string) => new RegExp(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, 'iu');
/** Every match, with a global copy, so no pattern keeps a place between calls. */
const all = (pattern: RegExp, text: string) =>
  text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`));
const blank = (pattern: RegExp, text: string) =>
  text.replace(new RegExp(pattern.source, `${pattern.flags}g`), ' ');

const FORMATS: readonly (readonly [RegExp, AudioFormat])[] = [
  [word('flac'), 'flac'],
  [word('alac'), 'alac'],
  [word('ape'), 'ape'],
  [word('wavpack|wv'), 'wavpack'],
  [word('wav|wave'), 'wav'],
  [word('dsd(?:64|128|256|512)?|dsf|dff'), 'dsd'],
  [word('mp3'), 'mp3'],
  [word('aac|m4a'), 'aac'],
  [word('ogg|vorbis'), 'vorbis'],
  [word('opus'), 'opus'],
  [word('wma'), 'wma'],
];

// In order: SACD before CD, so the narrower wins when both are there.
const SOURCES: readonly (readonly [RegExp, string])[] = [
  [word('sacd'), 'SACD'],
  [word('web(?:[-_ ]?(?:dl|rip))?|itunes|bandcamp|qobuz|tidal|deezer'), 'WEB'],
  [word('vinyl(?:[-_ ]?rip)?|\\d?lp|vls'), 'Vinyl'],
  [word('cassette|tape'), 'Cassette'],
  [word('blu[-_ ]?ray'), 'Blu-ray'],
  [word('dvd(?:[-_ ]?a(?:udio)?)?'), 'DVD'],
  [word('\\d{0,2}cd[smr]?|hdcd|cda|cd[-_ ]?rip'), 'CD'],
];

const DEPTH_AND_RATE =
  /(?<![\d.])(16|24|32)[-_ ]?(?:bits?|b)?[-_ /]?(44[.,]1|48|88[.,]2|96|176[.,]4|192|352[.,]8|384)[-_ ]?(?:khz|k)?(?![\p{L}\d])/iu;
const DEPTH = /(?<![\d.])(16|24|32)[-_ ]?bits?(?![\p{L}\d])/iu;
const RATE = /(?<![\d.])(44[.,]1|48|88[.,]2|96|176[.,]4|192|352[.,]8|384)[-_ ]?khz(?![\p{L}\d])/iu;
const HI_RES = word('hi[-_ ]?res');
const KBPS = /(?<![\d.])(\d{2,4})[-_ ]?(?:kbps|kbit\/?s|kb\/s|k)(?![\p{L}\d])/iu;
// A bare bitrate is read only where a lossy format is named.
const BARE_KBPS = /(?<![\p{L}\d.])(320|256|224|192|160|128|112|96|64)(?![\p{L}\d.])/u;
const VBR_PRESET = /(?<![\p{L}\d])(?:(?:vbr|lame)[-_ ]?)?v([0-2])(?![\p{L}\d])/iu;
const VBR = word('vbr');
const LOSSLESS = word('lossless');
const YEAR = /(?<!\d)((?:19|20)\d{2})(?!\d)/;
const YEAR_RANGE = /(?<!\d)((?:19|20)\d{2})\s?[-–~]\s?((?:19|20)\d{2})(?!\d)/;
const DISCOGRAPHY = word(
  'discography|discografia|discographie|diskografie|diskografia|discografía|complete(?: studio)? albums|studio albums|\\d+ albums|albums collection',
);
const EDITION = word(
  "deluxe|remaster(?:ed)?|expanded|anniversary|re-?issue|bonus|limited|collector[’']?s|special edition|edition",
);
const PROPER = word('proper');
const REPACK = word('repack|rerip');
// Catalogue numbers in scene names, such as (CAT123) or (XLLP-781).
const CATALOGUE = /^(?=[^\d]*\d)[A-Z\d]+(?:[-_. ][A-Z\d]+)*$/;
const BRACKETS = /[([{]([^()[\]{}]*)[)\]}]/g;
const ARTIST_SEPARATOR = /\s[-–—]\s/;

const has = (pattern: RegExp, text: string) => pattern.test(text);

/** Whether a word or bracket's text is about the release rather than the album. */
const isTag = (text: string): boolean =>
  YEAR.test(text) ||
  FORMATS.some(([pattern]) => pattern.test(text)) ||
  SOURCES.some(([pattern]) => pattern.test(text)) ||
  DEPTH.test(text) ||
  RATE.test(text) ||
  KBPS.test(text) ||
  VBR_PRESET.test(text) ||
  LOSSLESS.test(text) ||
  HI_RES.test(text) ||
  DISCOGRAPHY.test(text);

const toWords = (text: string) =>
  text
    .replace(/[_.]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

const tidy = (text: string) =>
  text
    .replace(/^[\s\-–—_.,:|/]+/, '')
    .replace(/[\s\-–—_.,:|/([{]+$/, '')
    .trim();

/** The artist as a name writes it. "VA" is Various Artists. */
const artistOf = (text: string): string | undefined => {
  const artist = tidy(text);
  if (artist === '') return undefined;
  return /^(?:va|v\.a\.?|various(?: artists)?)$/i.test(artist) ? 'Various Artists' : artist;
};

/** What the part of a name after the album says about the release. */
interface Tags {
  year?: number;
  music: ParsedMusic;
  source?: string;
}

function readTags(text: string, { scene }: { scene: boolean }): Tags {
  const music: ParsedMusic = { discography: DISCOGRAPHY.test(text) };
  let rest = text;

  const range = YEAR_RANGE.exec(rest);
  if (range?.[1] !== undefined && range[2] !== undefined) {
    music.fromYear = Number(range[1]);
    music.toYear = Number(range[2]);
    rest = rest.replace(range[0], ' ');
  }

  // Before the bitrate, so "24-192" isn't read as 192 kbps.
  for (const match of all(DEPTH_AND_RATE, rest)) {
    music.bitDepth ??= Number(match[1]);
    music.sampleRateKhz ??= Number(match[2]?.replace(',', '.'));
  }
  rest = blank(DEPTH_AND_RATE, rest);
  for (const match of all(DEPTH, rest)) music.bitDepth ??= Number(match[1]);
  rest = blank(DEPTH, rest);
  for (const match of all(RATE, rest)) {
    music.sampleRateKhz ??= Number(match[1]?.replace(',', '.'));
  }
  rest = blank(RATE, rest);
  if (music.bitDepth === undefined && HI_RES.test(rest)) music.bitDepth = 24;

  const year = music.fromYear === undefined ? YEAR.exec(rest)?.[1] : undefined;

  const formats = FORMATS.flatMap(([pattern, format]) => {
    const index = rest.search(pattern);
    return index === -1 ? [] : [{ index, format }];
  }).sort((a, b) => a.index - b.index);
  // Two formats, as in "FLAC + MP3", are read as the better one.
  const format =
    formats.find(({ format: found }) => isLossless(found))?.format ?? formats[0]?.format;
  const lossless = LOSSLESS.test(rest);
  const highResolution = music.bitDepth !== undefined || music.sampleRateKhz !== undefined;
  if (format !== undefined) music.format = format;
  // "Lossless" or a bit depth alone is nearly always FLAC.
  else if (lossless || highResolution) music.format = 'flac';
  // The scene's MP3 section leaves the format out of the name.
  else if (scene) music.format = 'mp3';
  if (music.format !== undefined) music.lossless = isLossless(music.format);

  if (music.format === 'mp3' || music.format === 'aac' || music.format === undefined) {
    const preset = VBR_PRESET.exec(rest)?.[1];
    if (preset !== undefined) music.vbr = `V${preset}` as 'V0' | 'V1' | 'V2';
    else if (VBR.test(rest)) music.vbr = 'other';
    const kbps =
      KBPS.exec(rest)?.[1] ??
      (music.format === undefined ? undefined : BARE_KBPS.exec(rest.replace(YEAR, ' '))?.[1]);
    if (kbps !== undefined && music.vbr === undefined) music.bitrateKbps = Number(kbps);
  }

  const source = SOURCES.find(([pattern]) => pattern.test(rest))?.[1];
  return {
    ...(year !== undefined && { year: Number(year) }),
    music,
    ...(source !== undefined && { source }),
  };
}

interface Split {
  artist?: string;
  album: string;
  /** Text after the album, about the release. */
  tags: string;
  /** Bracketed text in the album about its edition, such as "(Deluxe Edition)". */
  edition?: string;
  releaseGroup?: string;
  /** A year written before the album, as in "Artist - 1997 - Album". */
  year?: number;
}

/** The scene's names: words joined by underscores or dots, parts by hyphens, the group last. */
function splitScene(name: string): Split | undefined {
  // Hyphens inside brackets, as in a catalogue number, don't split the name.
  const guarded = name.replace(/[([][^()[\]]*[)\]]/g, (bracket) => bracket.replaceAll('-', '\0'));
  const parts = guarded.split('-').map((part) => part.replaceAll('\0', '-'));
  if (parts.length < 3) return undefined;
  const [artist = '', album = '', ...rest] = parts;
  const last = rest.at(-1) ?? '';
  const group = /^[\p{L}\d]+$/u.test(last) && !isTag(last) ? last : undefined;
  const middle = group === undefined ? rest : rest.slice(0, -1);
  const tags: string[] = [];
  const editions: string[] = [];
  const bracketed = /\(([^)]*)\)/.exec(album);
  if (bracketed?.[1] !== undefined && has(EDITION, bracketed[1])) editions.push(bracketed[1]);
  for (const part of middle) {
    const inner = /^\((.*)\)$/.exec(part)?.[1];
    if (inner !== undefined && CATALOGUE.test(inner)) continue;
    if (isTag(part) || PROPER.test(part) || REPACK.test(part)) tags.push(part);
    else if (tags.length === 0) editions.push(inner ?? part);
    else tags.push(part);
  }
  const title =
    bracketed?.[1] !== undefined && editions.includes(bracketed[1])
      ? album.replace(bracketed[0], '')
      : album;
  const edition = editions.map(toWords).join(' ');
  const found = artistOf(toWords(artist));
  return {
    ...(found !== undefined && { artist: found }),
    album: tidy(toWords(title)),
    tags: toWords(tags.join(' ')),
    ...(edition !== '' && { edition }),
    ...(group !== undefined && { releaseGroup: group }),
  };
}

/** Where the album's title ends: at the first bracket or word about the release. */
function titleEnd(text: string): number {
  let end = text.length;
  for (const match of text.matchAll(BRACKETS)) {
    const inner = match[1] ?? '';
    if (match.index > 0 && isTag(inner) && !has(EDITION, inner)) {
      end = match.index;
      break;
    }
  }
  // Words in brackets before the end are the album's, as in "(Remastered 2011)".
  const unbracketed = text.slice(0, end).replace(BRACKETS, (bracket) => ' '.repeat(bracket.length));
  const words = [...unbracketed.matchAll(/[^\s[\](){}]+/g)];
  for (const [index, found] of words.entries()) {
    // A year that starts the title is the title, as with Taylor Swift's 1989.
    if (index === 0) continue;
    const plain = found[0].replace(/[,;]+$/, '');
    const yearOnly = /^(?:19|20)\d{2}$/.test(plain);
    // A year counts only when what follows it is about the release too.
    const after = words.slice(index + 1).map((next) => next[0]);
    if (yearOnly ? after.every(isTag) : isTag(plain) && !/^\d+$/.test(plain)) {
      return Math.min(end, found.index);
    }
  }
  return end;
}

/** The trackers' names, with spaces: `Artist - Album (Year) [Tags] [Group]`. */
function splitSpaced(name: string): Split {
  let text = /\s/.test(name) ? name.replaceAll('_', ' ') : toWords(name);
  // A group after the tags, as in "FLAC-GRP".
  let releaseGroup = /(?<=[\p{L}\d\])])-([\p{L}\d]{2,20})$/u.exec(text)?.[1];
  if (releaseGroup !== undefined && isTag(releaseGroup)) releaseGroup = undefined;
  if (releaseGroup !== undefined) text = text.slice(0, -releaseGroup.length - 1);

  let artist: string | undefined;
  let year: number | undefined;
  const separator = ARTIST_SEPARATOR.exec(text);
  if (separator) {
    artist = artistOf(text.slice(0, separator.index));
    text = text.slice(separator.index + separator[0].length);
    // "Artist - 1997 - Album"
    const leading = /^((?:19|20)\d{2})\s[-–—]\s/.exec(text);
    if (leading?.[1] !== undefined) {
      year = Number(leading[1]);
      text = text.slice(leading[0].length);
    }
  }

  const end = titleEnd(text);
  let title = text.slice(0, end);
  const tags = text.slice(end);
  const editions: string[] = [];
  title = title.replace(BRACKETS, (bracket, inner: string) => {
    if (!has(EDITION, inner)) return bracket;
    editions.push(inner.trim());
    return ' ';
  });

  // The last bracket that says nothing about the release names who put it out.
  if (releaseGroup === undefined) {
    const last = [...tags.matchAll(BRACKETS)].at(-1);
    const inner = last?.[1]?.trim();
    const atEnd = last !== undefined && tidy(tags.slice(last.index + last[0].length)) === '';
    if (atEnd && inner && inner.length <= 30 && !isTag(inner) && !has(EDITION, inner)) {
      releaseGroup = inner;
    }
  }
  const edition = editions.join(' ');
  return {
    ...(artist !== undefined && { artist }),
    album: tidy(title.replace(/\s{2,}/g, ' ')),
    tags,
    ...(edition !== '' && { edition }),
    ...(releaseGroup !== undefined && { releaseGroup }),
    ...(year !== undefined && { year }),
  };
}

export const musicReleaseParser: ReleaseParser = {
  parse(rawTitle): ParsedRelease {
    const release = unreadRelease(rawTitle);
    const name = cleanName(rawTitle);
    if (name === undefined) return release;

    const scene = !/\s/.test(name) ? splitScene(name) : undefined;
    const split = scene ?? splitSpaced(name);
    const {
      year: tagYear,
      music,
      source,
    } = readTags(`${split.tags} ${split.edition ?? ''}`, {
      scene: scene !== undefined,
    });
    // The tags' year first: one in the edition is often the year of a remaster.
    const year = split.year ?? (YEAR.exec(split.tags) ? tagYear : undefined) ?? tagYear;
    if (split.artist !== undefined) music.artist = split.artist;
    const discography = music.discography || DISCOGRAPHY.test(split.album);
    music.discography = discography;
    const title = discography ? undefined : split.album || undefined;
    const quality = musicQualityOf(music);

    return {
      ...release,
      ...(title !== undefined && { title }),
      ...(year !== undefined && !discography && { year }),
      ...(quality !== undefined && { quality }),
      ...(source !== undefined && { source }),
      ...(split.releaseGroup !== undefined && { releaseGroup: split.releaseGroup }),
      ...(split.edition !== undefined && { edition: split.edition }),
      music,
      proper: PROPER.test(split.tags),
      repack: REPACK.test(split.tags),
    };
  },
};
