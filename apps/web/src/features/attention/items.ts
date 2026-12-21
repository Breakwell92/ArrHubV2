import {
  type AttentionAction,
  type AttentionEntry,
  type AttentionKind,
  type LanguageMatch,
  type LanguageVerdict,
  type ReleaseId,
  type SearchRelease,
  type ShortlistEntry,
  attentionActions,
  problemTypes,
} from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { releaseFacts } from '@/features/queue/release-facts';
import { formatSize } from '@/features/search/releases';

export type ActionName = AttentionAction['action'];
export type Tone = 'brand' | 'warning' | 'destructive' | 'muted';

/** What each kind of item asks, in a few words. */
export const kindDetails: Record<AttentionKind, { label: string; tone: Tone }> = {
  nothing_meets_requirements: { label: 'Nothing meets the requirements', tone: 'warning' },
  ai_unreachable: { label: "The AI model didn't answer", tone: 'warning' },
  low_confidence: { label: 'Not sure of the language', tone: 'warning' },
  approval_required: { label: 'Waiting for your approval', tone: 'brand' },
  failed_check: { label: 'Failed the language check', tone: 'destructive' },
  vpn_check_failed: { label: 'The VPN check failed', tone: 'destructive' },
  indexer_failing: { label: 'An indexer is failing', tone: 'destructive' },
  disk_space_low: { label: 'Disk space is low', tone: 'warning' },
  library_mismatch: { label: 'A library file is the wrong language', tone: 'destructive' },
  media_folder_missing: { label: 'A library folder is missing', tone: 'warning' },
  hard_links_unavailable: { label: 'Downloads are copied, not hard-linked', tone: 'warning' },
};

/** Where in the app an item is answered, for kinds the server can't answer with an action. */
const settingsLinks: Partial<Record<AttentionKind, { to: string; label: string }>> = {
  media_folder_missing: { to: '/settings/media-folders', label: 'Choose folders' },
};

/** The link to the settings that answer the item, shown as its likely answer. */
export const settingsLinkOf = (
  item: Pick<AttentionEntry, 'kind'>,
): { to: string; label: string } | undefined => settingsLinks[item.kind];

/** Kinds that offer several releases, each with its own Grab button. */
const offersToPick: ReadonlySet<AttentionKind> = new Set([
  'nothing_meets_requirements',
  'ai_unreachable',
]);

export const picksFromOffers = (item: Pick<AttentionEntry, 'kind'>): boolean =>
  offersToPick.has(item.kind);

/** One of an item's buttons, and the action it sends. */
export interface CardAction {
  /** Unique within the card, for a key and a test. */
  name: ActionName;
  action: AttentionAction;
  label: string;
  primary: boolean;
}

const labels: Record<Exclude<ActionName, 'grab'>, string> = {
  search_again: 'Search again',
  keep_anyway: 'Keep anyway',
  wait_for_match: 'Wait for a match',
  dismiss: 'Dismiss',
};

/** A library file has no download waiting: "search again" finds a replacement for it. */
const libraryLabels: Partial<Record<ActionName, string>> = {
  search_again: 'Search for a replacement',
  keep_anyway: 'Keep',
};

/** "Search again" on a failing indexer tests it now. */
const indexerLabels: Partial<Record<ActionName, string>> = { search_again: 'Try again' };

/** The release a single-release item is about, which "Grab this release" sends. */
export const releaseOf = (item: AttentionEntry): ReleaseId | undefined =>
  item.releaseId ?? (item.offers.length === 1 ? item.offers[0]?.releaseId : undefined);

/**
 * The buttons under an item, from what its kind allows, the likely answer first. A grab from several
 * offers sits on each offer instead. "Search again" checks the VPN again for an item about the
 * server, or tests a failing indexer, and an item that allows only "dismiss" makes it the likely
 * answer, unless a link to the settings is.
 */
export const cardActions = (item: AttentionEntry): CardAction[] => {
  const allowed = attentionActions[item.kind];
  // "Search again" checks the server again rather than searching for a title.
  const recheck =
    (item.kind === 'vpn_check_failed' && item.titleId === undefined) ||
    item.kind === 'indexer_failing';
  const actions = allowed.flatMap((name): CardAction[] => {
    if (name === 'grab') {
      const releaseId = releaseOf(item);
      if (picksFromOffers(item) || releaseId === undefined) return [];
      return [
        { name, action: { action: 'grab', releaseId }, label: 'Grab this release', primary: true },
      ];
    }
    const own =
      item.kind === 'library_mismatch'
        ? libraryLabels[name]
        : item.kind === 'indexer_failing'
          ? indexerLabels[name]
          : undefined;
    const label = own ?? (name === 'search_again' && recheck ? 'Check again' : labels[name]);
    const primary =
      (name === 'search_again' && recheck) ||
      (name === 'dismiss' && allowed.length === 1 && settingsLinkOf(item) === undefined);
    return [{ name, action: { action: name }, label, primary }];
  });
  return [...actions.filter((one) => one.primary), ...actions.filter((one) => !one.primary)];
};

/**
 * A nothing-meets item's message ends with the AI model's one-line comparison of the offers, after
 * "The nearest are offered.". Split off, so it can sit with the offers. Without it, all is message.
 */
export const splitComparison = (
  message: string,
): { message: string; comparison: string | undefined } => {
  const marker = 'The nearest are offered.';
  const at = message.indexOf(marker);
  if (at === -1) return { message, comparison: undefined };
  const comparison = message.slice(at + marker.length).trim();
  return {
    message: message.slice(0, at + marker.length),
    comparison: comparison === '' ? undefined : comparison,
  };
};

/** An offered release, with what a card shows about it. */
export interface OfferView {
  releaseId: ReleaseId;
  name: string;
  /** Such as WEB-DL 2160p, read from the name, or the quality's own name. */
  quality: string | undefined;
  /** Such as 23.5 GB. */
  size: string | undefined;
  /** Such as 3.5 GB over, when it is over the quality profile's limit. */
  over: string | undefined;
  seeders: number | undefined;
  score: number;
  meetsRequirements: boolean;
  reason: string | undefined;
  verdict: LanguageVerdict | undefined;
  languageMatch: LanguageMatch | undefined;
}

export const offerView = (entry: ShortlistEntry, release: SearchRelease | undefined): OfferView => {
  const name = release?.releaseName ?? entry.releaseId;
  const sizeBytes = entry.sizeBytes ?? release?.sizeBytes;
  const limit = release?.maxSizeBytes;
  const overBytes = sizeBytes !== undefined && limit !== undefined ? sizeBytes - limit : 0;
  return {
    releaseId: entry.releaseId,
    name,
    quality: releaseFacts(name).quality ?? entry.qualityName ?? release?.parsed.quality,
    size: sizeBytes === undefined ? undefined : formatSize(sizeBytes),
    over: overBytes > 0 ? `${formatSize(overBytes)} over` : undefined,
    seeders: entry.seeders ?? release?.seeders,
    score: entry.score,
    meetsRequirements: entry.meetsRequirements,
    reason: entry.reasons.length > 0 ? entry.reasons.join('. ') : undefined,
    verdict: entry.verdict ?? release?.verdict,
    languageMatch: release?.languageMatch,
  };
};

/** The item's offers, best first, each with its release's details. */
export const offerViews = (item: AttentionEntry): OfferView[] => {
  const releases = new Map(item.releases.map((release) => [release.id, release]));
  return [...item.offers]
    .sort((left, right) => right.score - left.score)
    .map((entry) => offerView(entry, releases.get(entry.releaseId)));
};

/** Quality, size and seeders in one line, such as "WEB-DL 1080p · 1.4 GB · 640 seeders". */
export const describeOffer = ({ quality, size, seeders }: OfferView): string =>
  [quality, size, seeders !== undefined && `${String(seeders)} seeders`]
    .filter(Boolean)
    .join(' · ');

/** The one release a low-confidence, approval or failed-check item is about. */
export const subjectView = (item: AttentionEntry): OfferView | undefined => {
  const releaseId = releaseOf(item);
  const release = item.releases.find((one) => one.id === releaseId);
  const entry = item.offers.find((offer) => offer.releaseId === releaseId);
  if (entry) return offerView(entry, release);
  if (!release) return undefined;
  return offerView(
    { releaseId: release.id, score: 0, reasons: [], meetsRequirements: true },
    release,
  );
};

/** A refused action in plain words. */
export const failureMessage = (error: unknown): string => {
  if (!(error instanceof ApiError)) {
    return "The server didn't answer. Check the connection and try again.";
  }
  if (error.type === problemTypes.vpnCheckFailed) {
    return `The VPN check failed, so nothing was sent: ${error.message}`;
  }
  if (error.type === problemTypes.alreadyResolved) return 'This was already dealt with.';
  if (error.type === problemTypes.validationFailed) {
    return `That can't be done here: ${error.message}`;
  }
  if (error.status === 404) return `That's no longer on offer: ${error.message}`;
  if (error.status === 409) return `It couldn't be done: ${error.message}`;
  if (error.status === 502) return `The download client didn't answer: ${error.message}`;
  return error.message;
};

export const isAlreadyResolved = (error: unknown): boolean =>
  error instanceof ApiError && error.type === problemTypes.alreadyResolved;
