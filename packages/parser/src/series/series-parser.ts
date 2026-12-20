// Ported from Parser.cs and ParserCommon.cs in Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Sonarr contributors, GPL-3.0.
import type { ParsedRelease, ReleaseParser } from '@arrhub/contracts';
import { cleanName } from '../common/clean-name.js';
import { parseEdition } from '../common/edition.js';
import { parseLanguages } from '../common/language.js';
import { parseQuality } from '../common/quality.js';
import { parseReleaseGroup, withoutGroup } from '../common/release-group.js';
import { unreadRelease } from '../common/release.js';
import { findTag, findTitleEnd } from '../common/tags.js';
import { isYear, readTitles } from '../common/title.js';
import { findEpisodes } from './episodes.js';

export const seriesReleaseParser: ReleaseParser = {
  parse(rawTitle): ParsedRelease {
    const release = unreadRelease(rawTitle);
    const cleaned = cleanName(rawTitle);
    if (cleaned === undefined) return release;
    const { name, notes } = rearrange(cleaned);

    const match = findEpisodes(name);
    const { start, end, ...numbers } = match ?? {};
    const titleEnd = start ?? findTitleEnd(name);
    const afterTitle = name.slice(end ?? titleEnd);
    const beforeNumbers = splitYear(cutTags(name.slice(0, titleEnd)));
    const year = beforeNumbers.year ?? readYear(afterTitle);
    const [title, ...alternativeTitles] = readTitles(
      beforeNumbers.title + readSecondTitle(afterTitle),
    );

    const releaseGroup = parseReleaseGroup(name, afterTitle);
    const words = withoutGroup(afterTitle, releaseGroup);
    const tag = findTag(words);
    // An episode title can hold a word such as "Uncut", so then look only after it.
    const edition = parseEdition(
      match?.complete === true ? words : tag === -1 ? '' : words.slice(tag),
    );

    return {
      ...release,
      ...numbers,
      ...(title !== undefined && { title }),
      alternativeTitles,
      ...(year !== undefined && { year }),
      // The words about the file can also come first: "Show [HDTV 1080p][Cap.101]".
      ...parseQuality(tag === -1 ? name : words, 'series'),
      ...(releaseGroup !== undefined && { releaseGroup }),
      ...(edition !== undefined && { edition }),
      ...parseLanguages(notes + words),
    };
  },
};

// Korean shows: Show.E05.190428.720p-NEXT
const KOREAN = /\.E(\d{2,4})\.\d{6}\.(?=.*-(?:F1RST|NEXT)$)/;
// [site]中文名[第01-15集][国语配音].Show.S01: a Chinese title and notes before the usual name
const CHINESE =
  /^(?:\[[^\]]{0,200}\])?[^[\]]{0,200}\[[全第](?:(\d{1,4})-)?(\d{1,4})[话集]\](?:\[[^\]]{0,200}\]){0,9}[-_. ]{1,3}(?=.*[-_. ]S\d{1,2}[-_. ])/;
// Show (2024/S01E07/WEB-DL/1080p)
const SPANISH = /^([^(]+)\s(?:\([^()]*\)\s)?\((\d{4})\/(?=S\d)/;

/** Puts names with their own layout into the usual order. `notes` is what that left out. */
function rearrange(name: string): { name: string; notes: string } {
  const [notes, first, last] = CHINESE.exec(name) ?? [];
  if (notes !== undefined) {
    const rest = name.slice(notes.length);
    if (first === undefined || last === undefined) return { name: rest, notes };
    const season = /[-_. ]S\d{1,2}(?=[-_. ])/;
    return { name: rest.replace(season, (match) => `${match}E${first}-${last}`), notes };
  }
  return { name: name.replace(KOREAN, '.S01E$1.').replace(SPANISH, '$1 ($2) - '), notes: '' };
}

/** "Show [HDTV 1080p]" without the brackets, when they hold words about the file. */
function cutTags(title: string): string {
  const bracket = title.lastIndexOf('[');
  if (bracket > 0 && findTag(title.slice(bracket)) !== -1) return title.slice(0, bracket);
  const tag = findTag(title);
  if (tag > 0) return title.slice(0, tag);
  // "Show E76 2024 08 08": the date is the better number, but E76 is not part of the title.
  return title.replace(/[-_. ](?:E\d{2,4}|Complete[-_. ]Series)[-_. ]?$/i, '');
}

function splitYear(title: string): { title: string; year?: number } {
  const match = /[-_. ([]((?:19|20)\d{2})[-_. )\][(]{0,5}$/.exec(title);
  const year = Number(match?.[1]);
  if (match === null || match.index === 0 || !isYear(year)) return { title };
  return { title: title.slice(0, match.index), year };
}

/** A year in brackets after the numbers. Not a range, which says when the whole show ran. */
function readYear(text: string): number | undefined {
  const year = /^[^[(]{0,10}[([]((?:19|20)\d{2})[)\],]/.exec(text)?.[1];
  return year === undefined ? undefined : Number(year);
}

/** "Спадок (S2E1) / Legacy (S2E1)" has the second title after the first numbers. */
function readSecondTitle(text: string): string {
  const title = /^\)\s\/\s([^/()]{1,200})\s\(/.exec(text)?.[1];
  return title === undefined ? '' : ` / ${title}`;
}
