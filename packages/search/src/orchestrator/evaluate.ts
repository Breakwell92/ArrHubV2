// Turns the releases a search found into a shortlist: match each to the title and the scope, apply
// each indexer's minimum seeders, then the hard filters and the rule score.
import type {
  Episode,
  IndexerId,
  LibraryItem,
  QualityProfile,
  Release,
  ReleaseMatch,
  SearchRelease,
  SearchScope,
  ShortlistEntry,
  ShortlistRejected,
} from '@arrhub/contracts';
import { checkSeeders } from '../filters/filters.js';
import type { BlockedRelease, LanguageHook, ShortlistTitle } from '../filters/filters.js';
import { checkSize } from '../quality/size.js';
import type { Runtime } from '../quality/size.js';
import type { RuleScore, ScoreOptions } from '../score/score.js';
import { nearestOffers } from '../shortlist/offers.js';
import type { Offer } from '../shortlist/offers.js';
import { buildShortlist } from '../shortlist/shortlist.js';

export interface Found {
  release: Release;
  match: ReleaseMatch;
}

export interface EvaluateContext {
  item: LibraryItem;
  scope: SearchScope;
  profile: Pick<QualityProfile, 'allowedQualities' | 'sizeLimits'>;
  /** Each indexer's own minimum. */
  minSeeders: (indexerId: IndexerId) => number;
  blocklist: readonly BlockedRelease[];
  /** Each indexer's place in the media type's order. Ties in score go to the lower. */
  indexerRank?: (indexerId: IndexerId) => number;
  /** The language filter. Without it, every language passes. */
  language?: LanguageHook;
  /** The rule score's reputation part, 0 to 1. Without it, every release is neutral. */
  reputation?: ScoreOptions['reputation'];
  now?: Date;
}

export interface Evaluation {
  entries: ShortlistEntry[];
  rejected: ShortlistRejected[];
  scores: Map<string, RuleScore>;
  /** Every release found, without the fields that can hold an indexer key. */
  releases: SearchRelease[];
  /** Only when nothing passed: the nearest offers, at most two. */
  offers: Offer[];
}

/** The episodes a scope asks for. Empty for a film, or a title with no known episodes. */
export const scopeEpisodes = (item: LibraryItem, scope: SearchScope): Episode[] => {
  if (scope.kind === 'episode') return [scope.episode];
  if (scope.kind === 'season') {
    return item.episodes.filter(({ seasonNumber }) => seasonNumber === scope.seasonNumber);
  }
  return [...item.episodes];
};

const episodeCode = ({ seasonNumber, episodeNumber }: Episode) =>
  `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;

/** Why a release that matches the title doesn't fit the scope, or nothing when it does. */
export const outsideScope = (
  episodes: readonly Episode[],
  item: LibraryItem,
  scope: SearchScope,
): string | undefined => {
  if (scope.kind === 'episode') {
    if (episodes.some(({ id }) => id === scope.episode.id)) return undefined;
    return `It does not hold ${episodeCode(scope.episode)}`;
  }
  if (scope.kind === 'season') {
    const season = String(scope.seasonNumber);
    if (episodes.some(({ seasonNumber }) => seasonNumber !== scope.seasonNumber)) {
      return `It holds more than season ${season}`;
    }
    const held = new Set(episodes.map(({ id }) => id));
    const missing = scopeEpisodes(item, scope).filter(({ id }) => !held.has(id));
    if (missing.length > 0) return `It is not the whole of season ${season}`;
  }
  return undefined;
};

/** The runtime the size limits are multiplied by. */
export const runtimeOf = (item: LibraryItem, scope: SearchScope): Runtime => {
  const episodes = scopeEpisodes(item, scope);
  const minutes =
    item.title.runtimeMinutes ?? episodes.find((e) => e.runtimeMinutes)?.runtimeMinutes;
  return {
    mediaType: item.title.mediaType,
    ...(minutes !== undefined && { minutes }),
    ...(episodes.length > 0 && { episodes: episodes.length }),
  };
};

// They can hold an indexer key.
const hiddenFields = new Set(['downloadUrl', 'guid', 'categories', 'attributes']);

/** A release as an interactive search shows it, with the most its profile allows. */
export const toSearchRelease = (release: Release, title: ShortlistTitle): SearchRelease => {
  const shown = Object.fromEntries(
    Object.entries(release).filter(([key]) => !hiddenFields.has(key)),
  ) as SearchRelease;
  const size = checkSize(release, title.profile, title.runtime);
  const maxBytes = 'range' in size ? size.range.maxBytes : undefined;
  return { ...shown, ...(maxBytes !== undefined && { maxSizeBytes: Math.round(maxBytes) }) };
};

/** The shortlist of what a search found, why the rest were rejected, and offers if none passed. */
export const evaluate = (found: readonly Found[], context: EvaluateContext): Evaluation => {
  const { item, scope, blocklist } = context;
  const title: ShortlistTitle = {
    profile: context.profile,
    runtime: runtimeOf(item, scope),
    languagePreference: item.title.languagePreference,
  };
  const rejected: ShortlistRejected[] = [];
  const kept: Release[] = [];
  const seen = new Set<string>();
  for (const { release, match } of found) {
    if (seen.has(release.id)) continue;
    seen.add(release.id);
    const wrong = match.matches ? outsideScope(match.episodes, item, scope) : match.reason;
    if (wrong !== undefined) {
      rejected.push({ releaseId: release.id, code: 'wrong_title', reason: wrong });
      continue;
    }
    const seeders = checkSeeders(release, context.minSeeders(release.indexerId));
    if (!seeders.ok) {
      rejected.push({ releaseId: release.id, code: 'seeders', reason: seeders.reason });
      continue;
    }
    kept.push(release);
  }
  // Seeders are checked above, against each indexer's own minimum.
  const options = {
    minSeeders: 0,
    blocklist,
    ...(context.now && { now: context.now }),
    ...(context.language && { language: context.language }),
    ...(context.reputation && { reputation: context.reputation }),
  };
  const shortlist = buildShortlist(kept, title, options);
  const { indexerRank } = context;
  const indexerOf = new Map(kept.map((release) => [release.id, release.indexerId]));
  const rank = (entry: ShortlistEntry) => {
    const indexerId = indexerOf.get(entry.releaseId);
    return indexerRank && indexerId ? indexerRank(indexerId) : 0;
  };
  const languageRank = (entry: ShortlistEntry) => shortlist.languageRanks.get(entry.releaseId) ?? 0;
  // Stable, so the shortlist's own order holds among equals.
  const entries = shortlist.entries.toSorted(
    (a, b) => languageRank(a) - languageRank(b) || b.score - a.score || rank(a) - rank(b),
  );
  const releases = found
    .filter(({ release }, index) => found.findIndex((f) => f.release.id === release.id) === index)
    .map(({ release }) => toSearchRelease(release, title));
  return {
    entries,
    rejected: [...rejected, ...shortlist.rejected],
    scores: shortlist.scores,
    releases,
    offers: entries.length === 0 ? nearestOffers(kept, title, options) : [],
  };
};
