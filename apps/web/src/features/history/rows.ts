import type { HistoryEntry } from '@arrhub/contracts';
import type { Tone } from '@/features/queue/format';
import { failedTypes, historyTypeDetails } from './history-filters';

/** An entry with what the cards and the table show about it. The message is its reason. */
export interface HistoryRow {
  entry: HistoryEntry;
  type: { label: string; tone: Tone };
  /** Whether a link to search for another release makes sense, after something failed. */
  searchable: boolean;
  posterUrl: string | undefined;
}

export const toHistoryRow = (entry: HistoryEntry, posterUrl: string | undefined): HistoryRow => ({
  entry,
  type: historyTypeDetails[entry.type],
  searchable: failedTypes.has(entry.type),
  posterUrl,
});
