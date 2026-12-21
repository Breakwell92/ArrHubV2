// The shortlist as the model sees it: compact JSON built from release and indexer data, the parsed
// quality, the language verdict's codes and the rule score. Never a title, overview, year or
// original language from the title's metadata, which can come from TMDB.
import type { LanguageVerdict, MediaType, Release, ShortlistEntry } from '@arrhub/contracts';

/**
 * A release as the pick sees it. The same fields as the search orchestrator's `PickRelease`, which
 * this package can't import, as `@arrhub/search` depends on it through `@arrhub/language`.
 */
export type AiPickRelease = Pick<
  Release,
  | 'id'
  | 'releaseName'
  | 'parsed'
  | 'indexerId'
  | 'sizeBytes'
  | 'seeders'
  | 'leechers'
  | 'publishDate'
>;

/** One shortlisted release. `PickCandidate` from `@arrhub/search` fits. */
export interface AiPickCandidate {
  release: AiPickRelease;
  entry: ShortlistEntry;
  /** The most the title's quality profile allows for this release, when there is a limit. */
  maxSizeBytes?: number;
}

/** One of the nearest offers when nothing meets the requirements. `OfferCandidate` fits. */
export interface AiOfferCandidate extends AiPickCandidate {
  kind: 'over_size' | 'lower_quality';
}

/** What the model sees of one release. A missing key is unknown. */
export interface ShortlistLine {
  n: number;
  name: string;
  quality?: string;
  sizeGb: number;
  limitGb?: number;
  seeders?: number;
  ageDays?: number;
  group?: string;
  audio?: string[];
  subs?: string[];
  langSure?: number;
  score: number;
  short?: AiOfferCandidate['kind'];
}

/** The most releases the model sees: the top-10 shortlist. */
export const maxShortlist = 10;
const maxNameLength = 160;
const dayMs = 24 * 60 * 60_000;

const gb = (bytes: number) => Math.round((bytes / 1e9) * 10) / 10;

const languageOf = (verdict: LanguageVerdict | undefined): Partial<ShortlistLine> => {
  if (!verdict) return {};
  return {
    ...(verdict.audioLanguages.length > 0 && { audio: [...verdict.audioLanguages] }),
    ...(verdict.subtitleLanguages.length > 0 && { subs: [...verdict.subtitleLanguages] }),
    langSure: Math.round(verdict.confidence * 100) / 100,
  };
};

/** One release as a line of the shortlist, numbered from 1. Only the fields listed here go out. */
export const toShortlistLine = (
  candidate: AiPickCandidate | AiOfferCandidate,
  index: number,
  now: Date,
): ShortlistLine => {
  const { release, entry, maxSizeBytes } = candidate;
  const quality = entry.qualityName ?? release.parsed.quality;
  const seeders = entry.seeders ?? release.seeders;
  const posted = release.publishDate ? Date.parse(release.publishDate) : Number.NaN;
  const ageDays = Number.isNaN(posted)
    ? undefined
    : Math.max(0, Math.floor((now.getTime() - posted) / dayMs));
  const group = release.parsed.releaseGroup;
  return {
    n: index + 1,
    name: release.releaseName.slice(0, maxNameLength),
    ...(quality !== undefined && { quality }),
    sizeGb: gb(entry.sizeBytes ?? release.sizeBytes),
    ...(maxSizeBytes !== undefined && { limitGb: gb(maxSizeBytes) }),
    ...(seeders !== undefined && { seeders }),
    ...(ageDays !== undefined && { ageDays }),
    ...(group !== undefined && { group }),
    ...languageOf(entry.verdict),
    score: Math.round(entry.score),
    ...('kind' in candidate && { short: candidate.kind }),
  };
};

/** The shortlist as compact JSON, one release to a line. */
export const shortlistJson = (
  candidates: readonly (AiPickCandidate | AiOfferCandidate)[],
  now: Date,
): string =>
  `[\n${candidates.map((candidate, index) => JSON.stringify(toShortlistLine(candidate, index, now))).join(',\n')}\n]`;

const mediaNames: Record<MediaType, string> = {
  film: 'a film',
  series: 'a TV series',
  anime: 'an anime',
  music: 'music',
  game: 'a game',
};

export interface PickPromptParts {
  mediaType: MediaType;
  candidates: readonly AiPickCandidate[];
  /** The user's taste, from their manual choices. */
  taste?: string | undefined;
  now: Date;
}

/** The prompt for a pick. Written here; the data parts come only from the shortlist. */
export const pickPrompt = ({ mediaType, candidates, taste, now }: PickPromptParts): string => {
  const sections = [`Which release should be downloaded? It is ${mediaNames[mediaType]}.`];
  if (taste) sections.push(`The user's taste: ${taste}`);
  sections.push(`Shortlist, best rule score first:\n${shortlistJson(candidates, now)}`);
  return sections.join('\n\n');
};

export interface ComparePromptParts {
  mediaType: MediaType;
  offers: readonly AiOfferCandidate[];
  now: Date;
}

/** The prompt for the comparison of the two nearest offers. */
export const comparePrompt = ({ mediaType, offers, now }: ComparePromptParts): string =>
  [
    `Nothing found for ${mediaNames[mediaType]} meets the user's rules. Compare the two nearest releases.`,
    `Releases:\n${shortlistJson(offers, now)}`,
  ].join('\n\n');
