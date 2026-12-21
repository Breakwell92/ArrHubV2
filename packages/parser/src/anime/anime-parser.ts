// Ported in part from Parser.cs and QualityParser.cs in Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Sonarr contributors, GPL-3.0.
import type { ParsedRelease, ReleaseParser } from '@arrhub/contracts';
import { cleanName } from '../common/clean-name.js';
import { parseEdition } from '../common/edition.js';
import { parseQuality } from '../common/quality.js';
import { parseReleaseGroup, withoutGroup } from '../common/release-group.js';
import { unreadRelease } from '../common/release.js';
import { findTag, findTitleEnd } from '../common/tags.js';
import { isYear } from '../common/title.js';
import { parseAnimeLanguages } from './languages.js';
import { findDashNumber, findNumbers, type AnimeNumbers } from './numbers.js';
import { readPart } from './part.js';
import { findNote, isNote, readNotes, readTitleRegion } from './titles.js';

export const animeReleaseParser: ReleaseParser = {
  parse(rawTitle): ParsedRelease {
    const release = unreadRelease(rawTitle);
    const name = cleanName(rawTitle);
    if (name === undefined) return release;

    const leading = readLeadingGroup(name);
    const body = name.slice(leading.end);
    const numbers = findNumbers(body);
    const { titleEnd, rest, year: filmYear } = splitBody(body, numbers);
    const after = body.slice(rest);
    const yearAfter = readYearAfter(after);
    const keepYear = yearAfter !== undefined || filmYear !== undefined;
    const region = readTitleRegion(body.slice(0, titleEnd), { keepYear });
    const afterTitle = body.slice(Math.min(region.end, titleEnd));
    // Words about the file can come before the title: "[BDMV] Title", "[JPN-ENG] Title".
    const before = /^(?:\s*\[[^\]]*\])+/.exec(body)?.[0] ?? '';
    // On Russian trackers, the parts after "|" list the voice studios.
    const cyrillic = /\p{sc=Cyrillic}/u.test(region.titles.join(''));
    const notes = readNotes(after, { pipes: !cyrillic });
    const releaseGroup = leading.group ?? readTrailingGroup(afterTitle, cyrillic);
    const named = notes.titles.filter((note) => note !== releaseGroup);
    const [title, ...alternativeTitles] = unique([...region.titles, ...named]);

    const words = before + withoutGroup(afterTitle, releaseGroup);
    const year = region.year ?? filmYear ?? yearAfter;
    const tag = findTag(words);
    const edition = parseEdition(tag === -1 ? '' : words.slice(tag));
    // Where the numbers are in the name is not part of the release.
    const numbered: Partial<AnimeNumbers> = { ...numbers };
    delete numbered.start;
    delete numbered.end;
    const absoluteEpisodes =
      numbered.absoluteEpisodes?.length === 0 && notes.absolute !== undefined
        ? [notes.absolute]
        : numbered.absoluteEpisodes;
    const special = readSpecial(name, numbered.seasons);
    const version = numbered.version ?? readVersion(body);
    const part = readPart(body, rest);

    return {
      ...release,
      ...numbered,
      ...(absoluteEpisodes !== undefined && { absoluteEpisodes }),
      complete: numbered.complete ?? (numbers === undefined && COMPLETE.test(body)),
      ...(title !== undefined && { title }),
      alternativeTitles,
      ...(year !== undefined && { year }),
      ...(special !== undefined && { special }),
      ...(version !== undefined && { version }),
      ...(part !== undefined && { part }),
      ...readQuality(words, numbers === undefined ? 'film' : 'series'),
      ...(releaseGroup !== undefined && { releaseGroup }),
      ...(edition !== undefined && { edition }),
      ...parseAnimeLanguages(words),
    };
  },
};

function readLeadingGroup(name: string): { group?: string; end: number } {
  const match = /^\[([^\]]{1,60})\]\s?/.exec(name);
  const group = match?.[1];
  // A group is never the whole name.
  if (match === null || group === undefined || match[0].length === name.length) return { end: 0 };
  // Brackets at the start that are not a group: [BDMV], [BATCH], [JPN-ENG], [台配] (a Taiwanese dub).
  if (/配$/.test(group) || !isGroup(group)) return { end: 0 };
  return { group, end: match[0].length };
}

interface BodyParts {
  titleEnd: number;
  /** Where the text after the title and the numbers starts. */
  rest: number;
  year?: number;
}

function splitBody(body: string, numbers: AnimeNumbers | undefined): BodyParts {
  if (numbers !== undefined) {
    // "Title - 15.5 (S00E01)": the dash ends the title even though the other numbers win.
    const dash = findDashNumber(body);
    const titleEnd = dash !== -1 && dash < numbers.start ? dash : numbers.start;
    return { titleEnd, rest: numbers.end };
  }

  // Without numbers, as for a film: the title ends at the year, or at the first word about the file
  // or the extra: "Another OVA - The Other".
  const note = findNote(body);
  const extra = /\s(?:OVAs?|OAV|ONA|OVD)(?![\p{L}\d])/u.exec(body)?.index ?? body.length;
  const words = Math.min(findTitleEnd(body), note === -1 ? body.length : note, extra);
  const years = [...body.slice(0, words).matchAll(/(?<=[\s.([])((?:19|20)\d{2})(?=[\s.)\]]|$)/g)]
    .filter((match) => isYear(Number(match[1])) && match.index > 1)
    .map((match) => ({ index: match.index, year: Number(match[1]) }));
  const bracketed = years.filter(({ index }) => /[([]/.test(body[index - 1] ?? ''));
  const found = bracketed.at(-1) ?? years.at(-1);
  if (found === undefined) return { titleEnd: words, rest: words };
  const start = /[([]/.test(body[found.index - 1] ?? '') ? found.index - 1 : found.index;
  return { titleEnd: start, rest: start, year: found.year };
}

/** A year in brackets right after the numbers: "Tokyo 2040 01-26 (1998)". */
function readYearAfter(text: string): number | undefined {
  const year = /^[^[(]{0,10}[([]((?:19|20)\d{2})[)\]]/.exec(text)?.[1];
  return year === undefined ? undefined : Number(year);
}

function readTrailingGroup(text: string, cyrillic: boolean): string | undefined {
  // "[Softsubs (HorribleSubs)]": the group that made the subtitles.
  const subs = /subs?\s?\(([^()]{2,30})\)/i.exec(text)?.[1];
  if (subs !== undefined) return subs;
  let tail = cyrillic ? text.replace(/\s\|.*$/, '') : text;
  const first = parseReleaseGroup('', tail);
  if (first !== undefined && isGroup(first)) return first;
  // "x264-CTR (English Dubbed Dual Audio)", "-CiNEPHiLES [4K]": notes after the group. Any words
  // in round brackets, but only notes in square ones, because [Group] is the group.
  const words: string[] = [];
  for (;;) {
    const note = /\s?(?:\(([^()]*)\)|\[([^[\]]*)\])\s*(?:\|[^|()[\]]*)?$/.exec(tail);
    const inside = note?.[1] ?? note?.[2];
    if (note === null || inside === undefined || note.index === 0) break;
    if (note[2] !== undefined && !isNote(inside)) break;
    words.push(inside);
    tail = tail.slice(0, note.index);
  }
  const group = words.length > 0 ? parseReleaseGroup('', tail) : undefined;
  if (group !== undefined && isGroup(group)) return group;
  // "(Darki) | FRENCH", "[ARR]", "(Golumpa Repost)": a word in brackets at the end.
  return words
    .map((word) => word.replace(/\sRepost$/i, ''))
    .find((word) => /^[A-Za-z\d][\w.-]{1,29}$/.test(word) && isGroup(word));
}

const isGroup = (word: string) => !isNote(word, { group: true });

const COMPLETE = /(?<![\p{L}\d])(?:Batch|Complete)(?![\p{L}\d])/iu;
const SPECIAL =
  /(?<![\p{L}\d])(?:(?<ova>OVAs?|OAV|OAD|OVD)|(?<ona>ONA)|(?<movie>Movies?|Films?|Gekijouban)|(?<special>Specials?|NCOP|NCED))(?![\p{L}\d])|(?<cinema>劇場版)/iu;

/** The first word that names an extra. A season 0 without one is a special. */
function readSpecial(name: string, seasons: readonly number[] | undefined) {
  const found = SPECIAL.exec(name)?.groups;
  if (found?.['ova'] !== undefined) return 'ova';
  if (found?.['ona'] !== undefined) return 'ona';
  if (found?.['movie'] !== undefined || found?.['cinema'] !== undefined) return 'movie';
  if (found?.['special'] !== undefined) return 'special';
  return seasons?.length === 1 && seasons[0] === 0 ? 'special' : undefined;
}

function readVersion(text: string): number | undefined {
  const version = /(?<![\p{L}]|\d\.)v([1-9])(?![\p{L}\d])/iu.exec(text)?.[1];
  return version === undefined ? undefined : Number(version);
}

// Ported from AnimeWebDlRegex in Sonarr's QualityParser.cs.
const ANIME_WEB = /\[WEB\]|[[(]WEB[ .]/i;
const SIZES = [2160, 1080, 720, 480];
const FRAME = /(?<![\p{L}\d])(\d{3,4})x(\d{3,4})(?![\p{L}\d])/u;

/** As for a series, with the anime ways of naming a WEB release and a frame size. */
function readQuality(text: string, kind: 'film' | 'series') {
  const quality = parseQuality(text, kind);
  if (/(?<![\p{L}\d])BDMV(?![\p{L}\d])/iu.test(text)) {
    return { ...quality, quality: 'BR-DISK', source: 'BluRay' };
  }
  const resolution = quality.resolution ?? readResolution(text);
  // Qualities are named after these sizes only.
  const size = SIZES.find((known) => known <= (resolution ?? 0));
  if (quality.source === undefined && ANIME_WEB.test(text)) {
    // Sonarr calls a WEB release without a resolution 720p.
    return { ...quality, quality: `WEBDL-${String(size ?? 720)}p`, source: 'WEB-DL' };
  }
  if (quality.resolution !== undefined || resolution === undefined) return quality;
  const named = quality.quality?.replace(/-\d{3,4}p$/, `-${String(size ?? 480)}p`);
  return { ...quality, ...(named !== undefined && { quality: named }), resolution };
}

/** "900p", or a frame size: 1920x1040 is 1080p and 1280x720 is 720p. */
function readResolution(text: string): number | undefined {
  const lines = /(?<![\p{L}\d])(\d{3,4})p(?![\p{L}\d])/iu.exec(text)?.[1];
  if (lines !== undefined) return Number(lines);
  const frame = FRAME.exec(text);
  if (frame === null) return undefined;
  const width = Number(frame[1]);
  if (width >= 3800) return 2160;
  if (width >= 1900) return 1080;
  if (width >= 1200) return 720;
  return undefined;
}

function unique(titles: readonly string[]): string[] {
  const seen = new Set<string>();
  return titles.filter((title) => {
    const key = title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
