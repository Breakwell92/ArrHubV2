// The hard filters: each release passes, or is refused with a code and a reason in words.
import type {
  BlocklistEntry,
  LanguagePreference,
  LanguageVerdict,
  QualityProfile,
  RejectionCode,
  Release,
} from '@arrhub/contracts';
import { checkSize } from '../quality/size.js';
import type { Runtime, SizeCheck } from '../quality/size.js';

/** What the filters and the score read: release data only, never metadata. */
export type ShortlistRelease = Pick<
  Release,
  | 'id'
  | 'titleId'
  | 'releaseName'
  | 'indexerId'
  | 'infoHash'
  | 'sizeBytes'
  | 'seeders'
  | 'publishDate'
  | 'parsed'
>;

/** What the filters need to know about the wanted title. */
export interface ShortlistTitle {
  profile: Pick<QualityProfile, 'allowedQualities' | 'sizeLimits'>;
  runtime: Runtime;
  /** Absent means any language. */
  languagePreference?: LanguagePreference | undefined;
}

/** The contract's codes, plus checkSize's refusal of a season pack with no episode count. */
export type FilterCode = RejectionCode | 'unknown_episodes';

export interface Rejection {
  code: FilterCode;
  reason: string;
}

export type FilterResult = { ok: true } | ({ ok: false } & Rejection);

/**
 * A pass can carry a rank, lower first, which orders the shortlist before the score: a fallback
 * language ranks below a full match. `note` is added to the entry's reasons.
 */
export type LanguageResult =
  | { ok: true; verdict?: LanguageVerdict; rank?: number; note?: string }
  | { ok: false; reason: string; verdict?: LanguageVerdict };

/** Whether a release's language meets the preference. The language engine fills it in phase 2. */
export type LanguageHook = (
  release: ShortlistRelease,
  preference: LanguagePreference,
) => LanguageResult;

export type BlockedRelease = Pick<BlocklistEntry, 'releaseName' | 'reason'> &
  Partial<Pick<BlocklistEntry, 'releaseId' | 'infoHash' | 'indexerId' | 'titleId'>>;

export interface FilterOptions {
  /** Fewer seeders than this is refused. Defaults to `defaultMinSeeders`. */
  minSeeders?: number;
  blocklist?: readonly BlockedRelease[];
  language?: LanguageHook;
}

// As Radarr and Sonarr: a torrent with nobody seeding it will never finish.
export const defaultMinSeeders = 1;

const pass: FilterResult = { ok: true };
const fail = (code: FilterCode, reason: string): FilterResult => ({ ok: false, code, reason });

/** Bytes as GB, as Radarr and Sonarr count them. */
export const formatGb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

export const checkQuality = (
  release: ShortlistRelease,
  profile: ShortlistTitle['profile'],
): FilterResult => {
  const { quality } = release.parsed;
  if (quality === undefined) return fail('quality', 'The quality is unknown');
  if (!profile.allowedQualities.includes(quality)) {
    return fail('quality', `${quality} is not allowed by the profile`);
  }
  return pass;
};

/** checkSize's answer as a filter, keeping its reasons. */
export const sizeFilter = (size: SizeCheck, sizeBytes: number): FilterResult => {
  if (size.ok) return pass;
  if (size.reason === 'unknown_episodes') {
    return fail('unknown_episodes', 'A season pack with no episode count cannot be size checked');
  }
  const guess = size.range.estimated ? ', from a guessed runtime' : '';
  if (size.reason === 'too_small') {
    return fail(
      'too_small',
      `${formatGb(sizeBytes)} is under the ${formatGb(size.range.minBytes)} minimum${guess}`,
    );
  }
  const max = size.range.maxBytes ?? 0;
  return fail('too_big', `${formatGb(sizeBytes)} is over the ${formatGb(max)} limit${guess}`);
};

export const checkReleaseSize = (release: ShortlistRelease, title: ShortlistTitle): FilterResult =>
  sizeFilter(checkSize(release, title.profile, title.runtime), release.sizeBytes);

/** A release with no seeder count passes, as in Radarr: the indexer didn't say. */
export const checkSeeders = (
  release: ShortlistRelease,
  minSeeders = defaultMinSeeders,
): FilterResult => {
  const { seeders } = release;
  if (seeders === undefined || seeders >= minSeeders) return pass;
  return fail('seeders', `${String(seeders)} seeders, under the minimum of ${String(minSeeders)}`);
};

const sameText = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/**
 * The entry that blocks a release: the same release, or the same torrent, or the same name at the
 * entry's indexer, or at any indexer when it has none.
 */
export const findBlock = (
  release: ShortlistRelease,
  blocklist: readonly BlockedRelease[],
): BlockedRelease | undefined =>
  blocklist.find((entry) => {
    if (entry.titleId && release.titleId && entry.titleId !== release.titleId) return false;
    if (entry.releaseId === release.id) return true;
    if (entry.infoHash && release.infoHash) return sameText(entry.infoHash, release.infoHash);
    if (entry.indexerId && entry.indexerId !== release.indexerId) return false;
    return sameText(entry.releaseName, release.releaseName);
  });

export const checkBlocklist = (
  release: ShortlistRelease,
  blocklist: readonly BlockedRelease[] = [],
): FilterResult => {
  const entry = findBlock(release, blocklist);
  return entry ? fail('blocklisted', `Blocklisted (${entry.reason.replaceAll('_', ' ')})`) : pass;
};

/** Phase 1: language passes until the language engine fills the hook. */
export const passLanguage: LanguageHook = () => ({ ok: true });

export const checkLanguage = (
  release: ShortlistRelease,
  preference: LanguagePreference,
  hook: LanguageHook = passLanguage,
): FilterResult => {
  const result = hook(release, preference);
  return result.ok ? pass : fail('language', result.reason);
};

export interface ReleaseCheck {
  /** Every filter the release fails, in the order they run. Empty when it passes. */
  failures: Rejection[];
  size: SizeCheck;
  verdict?: LanguageVerdict;
  /** From the language hook: 0 unless it ranks the release lower. */
  languageRank: number;
  languageNote?: string;
}

/** Runs every filter: quality, size, seeders, blocklist, then language. */
export const checkRelease = (
  release: ShortlistRelease,
  title: ShortlistTitle,
  options: FilterOptions = {},
): ReleaseCheck => {
  const size = checkSize(release, title.profile, title.runtime);
  const language = (options.language ?? passLanguage)(release, title.languagePreference ?? 'any');
  const results = [
    // A game's release has no video quality: its name says platform, region and version instead.
    title.runtime.mediaType === 'game' ? pass : checkQuality(release, title.profile),
    sizeFilter(size, release.sizeBytes),
    checkSeeders(release, options.minSeeders),
    checkBlocklist(release, options.blocklist),
    language.ok ? pass : fail('language', language.reason),
  ];
  const failures = results.flatMap((result) =>
    result.ok ? [] : [{ code: result.code, reason: result.reason }],
  );
  return {
    failures,
    size,
    ...(language.verdict && { verdict: language.verdict }),
    languageRank: (language.ok && language.rank) || 0,
    ...(language.ok && language.note && { languageNote: language.note }),
  };
};
