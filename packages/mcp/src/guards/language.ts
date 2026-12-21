import type {
  AiSettings,
  LanguageVerdict,
  ReleaseId,
  Search,
  SearchRelease,
  ShortlistEntry,
  ShortlistRejected,
} from '@arrhub/contracts';
import { scrubText } from '../tools/explain_release.js';

/*
 * The language gate for grabs the model asks for. The grab route (`POST /api/grabs`) is the user's
 * own grab path: it runs the VPN check, but not the language gate, since a person has seen the
 * verdict. A model hasn't, so these checks stand in for the gate, from what the search stored:
 *
 * - A release the search's language gate rejected, or one whose verdict is surely the wrong
 *   language (no match, at or above the confidence threshold), is refused.
 * - A release the user blocklisted is refused too: the model must not undo the user's choice.
 * - "Grab when confident" lets the model skip asking only for a release that meets the profile,
 *   fully matches the language preference, and whose verdict is at or above the threshold.
 */

/** One release of a search, with what the search made of it. */
export interface ReleaseInSearch {
  release: SearchRelease;
  entry?: ShortlistEntry;
  rejected?: ShortlistRejected;
  verdict?: LanguageVerdict;
}

export const findRelease = (search: Search, releaseId: ReleaseId): ReleaseInSearch | undefined => {
  const release = search.releases.find(({ id }) => id === releaseId);
  if (!release) return undefined;
  const entry = search.entries.find((item) => item.releaseId === releaseId);
  const rejected = search.rejected.find((item) => item.releaseId === releaseId);
  const verdict = release.verdict ?? entry?.verdict;
  return {
    release,
    ...(entry && { entry }),
    ...(rejected && { rejected }),
    ...(verdict && { verdict }),
  };
};

const percent = (confidence: number) => `${String(Math.round(confidence * 100))}% sure`;

/** A verdict in a few words, such as "audio en, ja; subtitles en (86% sure)". */
export const describeLanguage = (verdict: LanguageVerdict | undefined): string => {
  if (!verdict) return 'not judged yet';
  const audio = verdict.audioLanguages.length > 0 ? verdict.audioLanguages.join(', ') : 'unknown';
  const subs =
    verdict.subtitleLanguages.length > 0
      ? `; subtitles ${verdict.subtitleLanguages.join(', ')}`
      : '';
  return `audio ${audio}${subs} (${percent(verdict.confidence)})`;
};

/** Why the model may not grab this release, or undefined when it may, after asking. */
export const languageRefusal = (
  { release, rejected, verdict }: ReleaseInSearch,
  threshold: number,
): string | undefined => {
  if (rejected?.code === 'language') {
    return `Refused by the language gate: ${scrubText(rejected.reason, [], 160)}`;
  }
  if (rejected?.code === 'blocklisted') {
    return 'Refused: the release is on the blocklist. Only the user can take it off.';
  }
  if (release.languageMatch === 'no_match' && verdict && verdict.confidence >= threshold) {
    return `Refused by the language gate: it is the wrong language, ${describeLanguage(verdict)}.`;
  }
  return undefined;
};

/** True when "grab when confident" lets the model grab this release without asking. */
export const confidentEnough = (
  { release, entry, rejected, verdict }: ReleaseInSearch,
  threshold: number,
  autoGrab: AiSettings['autoGrab'] | undefined,
): boolean =>
  autoGrab === 'when_confident' &&
  rejected === undefined &&
  entry?.meetsRequirements === true &&
  release.languageMatch === 'match' &&
  verdict !== undefined &&
  verdict.confidence >= threshold;
