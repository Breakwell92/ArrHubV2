// The user's taste: what their manual choices say they prefer, as a short note for the pick prompt.
// It reads only release data from those choices: sizes, resolutions, seeders and release groups.
import type {
  PickedBy,
  Release,
  ReleaseId,
  ReleasePick,
  Shortlist,
  ShortlistId,
} from '@arrhub/contracts';

/** What a choice compares. */
export interface ChoiceFacts {
  sizeBytes: number;
  resolution?: number;
  seeders?: number;
  group?: string;
}

/** A manual choice, and the release the rules would have picked instead. */
export interface ManualChoice {
  chosen: ChoiceFacts;
  /** The top rule score of the shortlist. Absent when the user chose it. */
  passedOver?: ChoiceFacts;
}

/** What the taste reads. `Database` from `@arrhub/db` fits. */
export interface TasteStore {
  picks: { listRecent(pickedBy: PickedBy, limit: number): ReleasePick[] };
  shortlists: { get(id: ShortlistId): Shortlist | undefined };
  releases: { get(id: ReleaseId): Release | undefined };
}

/** How many recent manual choices the taste reads. */
export const tasteChoices = 20;
// The fewest choices that differ from the rules before a tendency counts, and the share of them.
const minDiffering = 2;
const minShare = 0.6;
// Sizes within this ratio of each other count as the same.
const sizeMargin = 1.2;
const maxGroups = 2;

const factsOf = (release: Release, shortlist: Shortlist): ChoiceFacts => {
  const entry = shortlist.entries.find(({ releaseId }) => releaseId === release.id);
  const seeders = entry?.seeders ?? release.seeders;
  const { resolution, releaseGroup } = release.parsed;
  return {
    sizeBytes: entry?.sizeBytes ?? release.sizeBytes,
    ...(resolution !== undefined && { resolution }),
    ...(seeders !== undefined && { seeders }),
    ...(releaseGroup !== undefined && { group: releaseGroup }),
  };
};

/**
 * The user's recent manual choices, each beside the shortlist's top rule score. A choice made
 * without a shortlist says nothing about what was passed over, so it is left out.
 */
export const manualChoices = (store: TasteStore, limit = tasteChoices): ManualChoice[] =>
  store.picks.listRecent('user', limit).flatMap((pick): ManualChoice[] => {
    const shortlist = pick.shortlistId && store.shortlists.get(pick.shortlistId);
    const chosen = store.releases.get(pick.releaseId);
    if (!shortlist || !chosen) return [];
    const top = shortlist.entries[0];
    if (!top || top.releaseId === chosen.id) return [{ chosen: factsOf(chosen, shortlist) }];
    const passedOver = store.releases.get(top.releaseId);
    if (!passedOver) return [];
    return [{ chosen: factsOf(chosen, shortlist), passedOver: factsOf(passedOver, shortlist) }];
  });

type Leaning = 'less' | 'more' | undefined;

/** Which way the choices lean on one measure, when they clearly do. */
const leaning = (
  choices: readonly ManualChoice[],
  measure: (facts: ChoiceFacts) => number | undefined,
  margin: number,
): Leaning => {
  let less = 0;
  let more = 0;
  for (const { chosen, passedOver } of choices) {
    if (!passedOver) continue;
    const mine = measure(chosen);
    const theirs = measure(passedOver);
    if (mine === undefined || theirs === undefined) continue;
    if (mine * margin < theirs) less += 1;
    else if (mine > theirs * margin) more += 1;
  }
  const total = less + more;
  if (less >= minDiffering && less / total >= minShare) return 'less';
  if (more >= minDiffering && more / total >= minShare) return 'more';
  return undefined;
};

/** Release groups the user chose more than once, most chosen first. */
const favouriteGroups = (choices: readonly ManualChoice[]): string[] => {
  const counts = new Map<string, number>();
  for (const { chosen } of choices) {
    if (chosen.group) counts.set(chosen.group, (counts.get(chosen.group) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count >= minDiffering)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxGroups)
    .map(([group]) => group);
};

/**
 * A short note on what the user's manual choices say they prefer, such as "prefers smaller files
 * and lower resolutions (from 6 manual choices)". Undefined when they say nothing clear.
 */
export const tasteNote = (choices: readonly ManualChoice[]): string | undefined => {
  const leanings: string[] = [];
  const size = leaning(choices, ({ sizeBytes }) => sizeBytes, sizeMargin);
  if (size) leanings.push(size === 'less' ? 'prefers smaller files' : 'prefers larger files');
  const resolution = leaning(choices, ({ resolution }) => resolution, 1);
  if (resolution) {
    leanings.push(resolution === 'less' ? 'takes lower resolutions' : 'prefers higher resolutions');
  }
  const seeders = leaning(choices, ({ seeders }) => seeders, sizeMargin);
  if (seeders) {
    leanings.push(seeders === 'less' ? 'does not mind fewer seeders' : 'prefers more seeders');
  }
  const groups = favouriteGroups(choices);
  if (groups.length > 0) leanings.push(`often picks releases by ${groups.join(' or ')}`);
  if (leanings.length === 0) return undefined;
  const from = `from ${String(choices.length)} manual choices`;
  return `${joinAll(leanings)} (${from})`;
};

const joinAll = (parts: readonly string[]): string =>
  parts.length <= 1
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`;

/** The taste note from the store's recent manual choices. */
export const tasteFromStore = (store: TasteStore, limit = tasteChoices): string | undefined =>
  tasteNote(manualChoices(store, limit));
