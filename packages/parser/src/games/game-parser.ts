// Written for ArrHub: neither Radarr nor Sonarr reads game releases.
import type {
  GamePlatform,
  LanguageCode,
  ParsedGameRelease,
  ParsedRelease,
  ReleaseParser,
} from '@arrhub/contracts';
import { cleanName } from '../common/clean-name.js';
import { parseLanguages } from '../common/language.js';
import { unreadRelease } from '../common/release.js';
import { isYear, readTitles } from '../common/title.js';
import {
  DLC,
  EXTENSION_PLATFORMS,
  FORMAT,
  GROUP_PLATFORMS,
  INCLUDED,
  LANGUAGE_WORD,
  LANGUAGE_LIST,
  MULTI,
  PLATFORM_WORDS,
  PROPER,
  REGION_WORDS,
  REPACK,
  TAG,
  UPDATE,
  VERSION,
  WEAK_TAG,
  type WordRule,
} from './words.js';

// Extensions a game name may end in, beyond those `cleanName` takes off.
const GAME_EXTENSION =
  /\.(?:nsp|nsz|xci|xcz|iso|chd|rvz|wbfs|wua|wux|pkg|cso|vpk|cia|3ds|nds|gba|gbc|gb|sfc|smc|nes|n64|z64|v64|md|gen|smd|gdi|cdi|bin|cue)$/i;
const YEAR = /(?<![\p{L}\d])((?:19|20)\d{2})(?![\p{L}\d])/gu;
const BRACKET = /[([]/g;

interface Found<Value> {
  start: number;
  end: number;
  value: Value;
  weak: boolean;
}

/** Every match of the rules, without overlaps: at one place the longest wins. */
function findWords<Value>(text: string, rules: readonly WordRule<Value>[]): Found<Value>[] {
  const all = rules.flatMap(({ pattern, value, weak = false }) =>
    [...text.matchAll(pattern)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
      value,
      weak,
    })),
  );
  all.sort((left, right) => left.start - right.start || right.end - left.end);
  const kept: Found<Value>[] = [];
  for (const found of all) {
    if (kept.some((other) => found.start < other.end && other.start < found.end)) continue;
    kept.push(found);
  }
  return kept;
}

const matches = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    match,
  }));

/** Takes the group off the end: "-VENOM", or a last bracket that isn't a tag, "[FitGirl Repack]". */
function splitGroup(name: string): { rest: string; group?: string } {
  const bracketed = /\s*\[([^[\]]{2,40})\]$/.exec(name);
  if (bracketed?.[1] !== undefined && !isTagText(bracketed[1])) {
    return { rest: name.slice(0, bracketed.index), group: bracketed[1].trim() };
  }
  const dashed = /(?<=[^\s-])-([\p{L}\d]{2,30})$/u.exec(name);
  if (dashed?.[1] !== undefined && !isTagText(dashed[1])) {
    return { rest: name.slice(0, dashed.index), group: dashed[1] };
  }
  return { rest: name };
}

/** Whether a bracket's text is only about the release, such as "NSP" or "MULTi5". */
function isTagText(text: string): boolean {
  const spaced = text.replace(/[._]/g, ' ');
  const words = [
    ...findWords(spaced, PLATFORM_WORDS),
    ...findWords(spaced, REGION_WORDS),
    ...matches(spaced, TAG),
    ...matches(spaced, WEAK_TAG),
    ...matches(spaced, FORMAT),
  ];
  const left = words
    .toSorted((a, b) => b.start - a.start)
    .reduce((rest, { start, end }) => rest.slice(0, start) + rest.slice(end), spaced);
  return /^[\s,+&-]*$/.test(left);
}

/**
 * Where the title ends: at a bracket, a year or a word about the release. A weak word, which can be
 * part of a title, counts only when another such word or the end comes after it.
 */
function findTitleEnd(text: string): number {
  const strong = [
    ...findWords(text, PLATFORM_WORDS).filter(({ weak }) => !weak),
    ...findWords(text, REGION_WORDS).filter(({ weak }) => !weak),
    ...matches(text, TAG),
    ...matches(text, BRACKET),
  ].map(({ start, end }) => ({ start, end }));
  const weak = [
    ...findWords(text, PLATFORM_WORDS).filter(({ weak: isWeak }) => isWeak),
    ...findWords(text, REGION_WORDS).filter(({ weak: isWeak }) => isWeak),
    ...matches(text, WEAK_TAG),
    ...matches(text, LANGUAGE_WORD),
    ...matches(text, YEAR).filter(({ match }) => isYear(Number(match[1]))),
  ].map(({ start, end }) => ({ start, end }));
  const starts = new Set([...strong, ...weak].map(({ start }) => start));
  const followed = (end: number) => {
    const next = end + (/^\s*/.exec(text.slice(end))?.[0].length ?? 0);
    return next >= text.length || starts.has(next);
  };
  const ends = [
    ...strong.filter(({ start }) => start > 0),
    ...weak.filter(({ start, end }) => start > 0 && followed(end)),
  ].map(({ start }) => start);
  return Math.min(text.length, ...ends);
}

const languageCode = (text: string): LanguageCode | undefined => {
  const code = text.toLowerCase();
  return /^[a-z]{2}(?:-[a-z]+)?$/.test(code) ? (code.slice(0, 2) as LanguageCode) : undefined;
};

/** Whether the word at `start` is something the release only has with the game. */
const included = (before: string) => INCLUDED.test(before);

const firstOf = <Value>(found: readonly Found<Value>[]) =>
  found.toSorted((a, b) => a.start - b.start)[0]?.value;

export const gameReleaseParser: ReleaseParser = {
  parse(rawTitle): ParsedRelease {
    const release = unreadRelease(rawTitle);
    const trimmed = rawTitle.trim();
    const extension = /\.([a-z\d]{2,4})$/i.exec(trimmed)?.[1]?.toLowerCase();
    const name = cleanName(trimmed.replace(GAME_EXTENSION, ''));
    if (name === undefined) return release;

    const { rest, group } = splitGroup(name);
    // Dots and underscores are spaces, except in a version such as v1.0.2.
    const text = rest.replace(/_|\.(?!\d)|(?<!\d)\./g, ' ');
    const titleEnd = findTitleEnd(text);
    const [title, ...alternativeTitles] = readTitles(text.slice(0, titleEnd));
    const tags = text.slice(titleEnd);

    const platforms = findWords(tags, PLATFORM_WORDS);
    const regions = findWords(tags, REGION_WORDS);
    const platform: GamePlatform | undefined =
      firstOf(platforms) ??
      (extension === undefined ? undefined : EXTENSION_PLATFORMS[extension]) ??
      (group === undefined ? undefined : GROUP_PLATFORMS[group.toLowerCase()]);

    const year = matches(tags, YEAR)
      .map(({ match }) => Number(match[1]))
      .find(isYear);
    const version = matches(tags, VERSION)[0]?.match;
    const versionText =
      version?.[1] ?? (version?.[2] === undefined ? version?.[3] : `build ${version[2]}`);
    const game: ParsedGameRelease = {
      regions: [
        ...new Set(regions.toSorted((a, b) => a.start - b.start).map(({ value }) => value)),
      ],
      ...(versionText !== undefined && { version: versionText }),
      update: matches(tags, UPDATE).some(({ start }) => !included(text.slice(0, titleEnd + start))),
      dlc: matches(tags, DLC).some(({ start }) => !included(text.slice(0, titleEnd + start))),
    };

    // The platform and region words are blanked, so "PAL" or "JAP" aren't read as languages.
    const blanked = [...platforms, ...regions].reduce(
      (all, { start, end }) => all.slice(0, start) + ' '.repeat(end - start) + all.slice(end),
      tags,
    );
    const languages = parseLanguages(blanked);
    const listed = matches(tags, LANGUAGE_LIST);
    const audio = new Set<LanguageCode>(languages.audioLanguages);
    for (const { match } of listed) {
      for (const code of (match[1] ?? '').split(',').map(languageCode)) {
        if (code !== undefined) audio.add(code);
      }
    }
    const tokens = [
      ...languages.languageTokens.map((token) => ({ token, start: tags.indexOf(token) })),
      ...matches(tags, MULTI).map(({ start, match }) => ({ token: match[0], start })),
      ...listed.map(({ start, match }) => ({ token: match[1] ?? '', start })),
    ]
      .toSorted((a, b) => a.start - b.start)
      .map(({ token }) => token);
    const format =
      matches(tags, FORMAT)[0]?.match[1]?.toLowerCase() ??
      (extension !== undefined && `.${extension}`.search(FORMAT) !== -1 ? extension : undefined);

    return {
      ...release,
      ...(title !== undefined && { title }),
      alternativeTitles,
      ...(year !== undefined && { year }),
      ...(group !== undefined && { releaseGroup: group }),
      ...(platform !== undefined && { platform }),
      ...(format !== undefined && { container: format }),
      audioLanguages: [...audio],
      subtitleLanguages: languages.subtitleLanguages,
      languageTokens: [...new Set(tokens.filter(Boolean))],
      proper: tags.search(PROPER) !== -1,
      repack: tags.search(REPACK) !== -1,
      game,
    };
  },
};
