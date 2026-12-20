// Ported from Parser.cs in Radarr (src/NzbDrone.Core/Parser).
// Copyright the Radarr contributors, GPL-3.0.
import type { ParsedRelease, ReleaseParser } from '@arrhub/contracts';
import { cleanName } from '../common/clean-name.js';
import { parseEdition, splitEdition } from '../common/edition.js';
import { parseLanguages } from '../common/language.js';
import { parseQuality } from '../common/quality.js';
import { parseReleaseGroup, withoutGroup } from '../common/release-group.js';
import { unreadRelease } from '../common/release.js';
import { findTitleEnd } from '../common/tags.js';
import { isYear, readTitles } from '../common/title.js';

const YEAR = /(?<!\d)([([]?)((?:18|19|20)\d{2})(?![\dpix])/gi;
// German names often leave the year out or put it last. Other languages are found in titles.
const GERMAN = /(?<=[-_. ])(?<!(?:^|[-_. ])(?:Good|The)[-_. ])(?:German|TrueFrench)(?![\p{L}\d])/iu;

export const filmReleaseParser: ReleaseParser = {
  parse(rawTitle): ParsedRelease {
    const release = unreadRelease(rawTitle);
    const name = cleanName(rawTitle);
    if (name === undefined) return release;

    const { titleEnd, tagsStart, year } = splitName(name);
    const beforeYear = splitEdition(name.slice(0, titleEnd));
    const [title, ...alternativeTitles] = readFilmTitles(beforeYear.title);

    const tags = name.slice(tagsStart);
    const releaseGroup = parseReleaseGroup(name, tags, { bareWord: true });
    const words = withoutGroup(tags, releaseGroup);
    const edition = beforeYear.edition ?? parseEdition(words);

    return {
      ...release,
      ...(title !== undefined && { title }),
      alternativeTitles,
      ...(year !== undefined && { year }),
      ...parseQuality(words, 'film'),
      ...(releaseGroup !== undefined && { releaseGroup }),
      ...(edition !== undefined && { edition }),
      ...parseLanguages(words),
    };
  },
};

interface NameParts {
  titleEnd: number;
  tagsStart: number;
  year?: number;
}

/** The title ends at the year. Without one, it ends at the first word about the file. */
function splitName(name: string): NameParts {
  const tag = findTitleEnd(name);
  const german = GERMAN.exec(name)?.index ?? name.length;
  const years = [...name.matchAll(YEAR)]
    .map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
      bracketed: match[1] !== '',
      year: Number(match[2]),
    }))
    .filter(({ start, year }) => start > 0 && isYear(year));

  // The last one, because an earlier one is part of the title: "Wonder Woman 1984 (2020)".
  const beforeTags = years.filter(({ start }) => start < tag);
  const found = beforeTags.findLast(({ bracketed }) => bracketed) ?? beforeTags.at(-1);
  if (found !== undefined && found.start < german) {
    return { titleEnd: found.start, tagsStart: found.end, year: found.year };
  }

  const titleEnd = Math.min(tag, german);
  const later = years.find(({ start }) => start > titleEnd);
  return { titleEnd, tagsStart: titleEnd, ...(later !== undefined && { year: later.year }) };
}

/** Also reads a second title in brackets: "Lilya 4-Ever [Lilja 4-Ever].2002". */
function readFilmTitles(text: string): string[] {
  const [, first, second] = /^([^[\]]+)\[([^[\]]+)\][-_. ]*$/.exec(text) ?? [];
  if (first === undefined || second === undefined) return readTitles(text);
  return [...new Set([...readTitles(first), ...readTitles(second)])];
}
