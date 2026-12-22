import type { HistoryEntry } from '@arrhub/contracts';
import type { Tone } from '@/features/queue/format';
import { failedTypes, historyTypeDetails } from './history-filters';

/** One thing that happened to a release. */
export interface HistoryStep {
  entry: HistoryEntry;
  label: string;
  tone: Tone;
}

/** Everything that happened to one release of a title, as one card or table row. */
export interface HistoryRow {
  key: string;
  /** The newest entry. */
  latest: HistoryEntry;
  /** Such as S02E04, which tells a series' cards apart. Absent for films and whole titles. */
  episode: string | undefined;
  /** Oldest first, each kind once. */
  steps: HistoryStep[];
  /** Whether a link to search for another release makes sense, when the last thing went wrong. */
  searchable: boolean;
}

/** Entries of the same release belong together. One that names no release stands alone. */
const keyOf = (entry: HistoryEntry) =>
  `${entry.titleId}:${entry.releaseId ?? entry.grabId ?? entry.id}`;

/** The season and episode in a release name. Entries have them only in their message. */
const episodeIn = (message: string) =>
  /(?<![a-z0-9])s\d{1,4}(?:[ .]?e\d{1,4}(?:-?e?\d{1,4}(?![a-z0-9]))*)?(?![a-z0-9])/i
    .exec(message)?.[0]
    .replace(/[ .]/g, '')
    .toUpperCase();

/** Groups entries, given newest first, by release. The one with the newest entry comes first. */
export const toHistoryRows = (entries: readonly HistoryEntry[]): HistoryRow[] => {
  const groups = new Map<string, [HistoryEntry, ...HistoryEntry[]]>();
  for (const entry of entries) {
    const key = keyOf(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups].map(([key, group]) => {
    // A kind that happened again, such as an import tried twice, counts once, when it last did.
    const newestOfEach = group.filter(
      ({ type }, index) => group.findIndex((other) => other.type === type) === index,
    );
    return {
      key,
      latest: group[0],
      episode: group.map(({ message }) => episodeIn(message)).find(Boolean),
      steps: newestOfEach.reverse().map((entry) => ({ entry, ...historyTypeDetails[entry.type] })),
      searchable: failedTypes.has(group[0].type),
    };
  });
};
