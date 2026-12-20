import type { QueueItem } from '@arrhub/contracts';
import {
  describeVerdict,
  downloadStatusDetails,
  formatEta,
  formatSpeed,
  importStatusDetails,
  type Tone,
} from './format';
import type { LanguageCheck } from './queue-store';

export interface QueueStatus {
  label: string;
  tone: Tone;
  /** What the import or the language check said, or the download client's error. */
  note?: string | undefined;
  /** Whether it still moves, so the speed and time left mean something. */
  active: boolean;
}

/** What to say about a download: its state, then the import and language check once they ran. */
export const queueStatus = (item: QueueItem, check?: LanguageCheck): QueueStatus => {
  const result = item.importResult;
  if (result) {
    const { label, tone } = importStatusDetails[result.status];
    const verdict = result.verdict ?? check?.verdict;
    return {
      label,
      tone,
      note: result.error ?? (verdict && describeVerdict(verdict)),
      active: false,
    };
  }
  if (check) {
    return {
      label: check.passed ? 'Language check passed' : 'Language check failed',
      tone: check.passed ? 'brand' : 'destructive',
      note: describeVerdict(check.verdict),
      active: item.status === 'downloading',
    };
  }
  if (item.status === 'complete') {
    return { label: 'Waiting to import', tone: 'muted', note: item.error, active: false };
  }
  const { label, tone } = downloadStatusDetails[item.status];
  return { label, tone, note: item.error, active: item.status === 'downloading' };
};

/** Speed and time left, such as "9.0 MB/s · 4 min left", while it downloads. */
export const transferText = (item: QueueItem): string | undefined => {
  if (item.status !== 'downloading') return undefined;
  const parts = [formatSpeed(item.downloadBytesPerSecond)];
  if (item.etaSeconds !== undefined) parts.push(`${formatEta(item.etaSeconds)} left`);
  return parts.join(' · ');
};

export type QueueAction = 'remove' | 'blocklist' | 'searchAgain';

export const queueActions: Record<
  QueueAction,
  { menu: string; title: string; confirm: string; blocklist: boolean; searchAgain: boolean }
> = {
  remove: {
    menu: 'Remove',
    title: 'Remove this download?',
    confirm: 'Remove',
    blocklist: false,
    searchAgain: false,
  },
  blocklist: {
    menu: 'Remove and blocklist',
    title: 'Remove and blocklist?',
    confirm: 'Remove and blocklist',
    blocklist: true,
    searchAgain: false,
  },
  searchAgain: {
    menu: 'Search again',
    title: 'Remove and search again?',
    confirm: 'Search again',
    blocklist: true,
    searchAgain: true,
  },
};
