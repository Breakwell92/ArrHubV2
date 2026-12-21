import type { LanguageMatch, LanguageVerdict, QueueItem } from '@arrhub/contracts';
import {
  describeVerdict,
  downloadStatusDetails,
  formatBytes,
  formatEta,
  formatPercent,
  formatSpeed,
  importStatusDetails,
  type Tone,
} from './format';
import type { ImportRetry } from './import-retry';
import type { LanguageCheck } from './queue-store';
import { releaseFacts } from './release-facts';
import { type QueueStatus, queueStatus } from './status';

export interface Labelled {
  label: string;
  tone: Tone;
  note?: string | undefined;
}

/** A download with everything its row and its drawer show about it. */
export interface QueueRow {
  item: QueueItem;
  status: QueueStatus;
  /** Such as S01E03, or Episode 6 for an anime numbered from the start. */
  episode: string | undefined;
  /** What it is now, shown in the row only when it isn't simply downloading. */
  marker: Labelled | undefined;
  /** Such as 4 min left, while it downloads and the client can tell. */
  eta: string | undefined;
  /** Such as 9.0 MB/s, while it downloads. */
  speed: string | undefined;
  percent: string;
  /** Such as 1.2 GB of 3.4 GB, or just the size once it is all there. */
  size: string;
  /** What the download client says, such as Stalled or Downloaded. */
  state: Labelled;
  /** Such as WEB-DL 1080p, read from the release name. */
  quality: string | undefined;
  importResult: Labelled | undefined;
  languageCheck: Labelled | undefined;
  /** The check's verdict, for its badge and its signals. */
  verdict: LanguageVerdict | undefined;
  /** A check that passed met the title's preference, and one that failed didn't. */
  languageMatch: LanguageMatch | undefined;
  error: string | undefined;
  /** Whether its import failed, so it can be tried again now. */
  canRetryImport: boolean;
  /** The latest "Retry import", while it runs and once it ended. */
  retry: ImportRetry | undefined;
}

const languageCheckOf = (item: QueueItem, check: LanguageCheck | undefined) => {
  if (check) {
    return {
      label: check.passed ? 'Passed' : 'Failed',
      tone: check.passed ? 'brand' : 'destructive',
      note: describeVerdict(check.verdict),
    } satisfies Labelled;
  }
  const verdict = item.importResult?.verdict;
  if (!verdict) return undefined;
  const passed = item.importResult?.status !== 'rejected';
  return {
    label: passed ? 'Passed' : 'Failed',
    tone: passed ? 'brand' : 'destructive',
    note: describeVerdict(verdict),
  } satisfies Labelled;
};

export const toRow = (
  item: QueueItem,
  check: LanguageCheck | undefined,
  retry?: ImportRetry,
): QueueRow => {
  const status = queueStatus(item, check);
  const done = item.downloadedBytes >= item.sizeBytes;
  const downloading = item.status === 'downloading';
  const facts = releaseFacts(item.torrentName);
  const result = item.importResult;
  const verdict = check?.verdict ?? result?.verdict;
  const passed = check ? check.passed : result?.status !== 'rejected';
  return {
    item,
    status,
    episode: facts.episode,
    marker: status.label === 'Downloading' ? undefined : { label: status.label, tone: status.tone },
    eta:
      downloading && item.etaSeconds !== undefined
        ? `${formatEta(item.etaSeconds)} left`
        : undefined,
    speed: downloading ? formatSpeed(item.downloadBytesPerSecond) : undefined,
    percent: formatPercent(item.progress),
    size: done
      ? formatBytes(item.sizeBytes)
      : `${formatBytes(item.downloadedBytes)} of ${formatBytes(item.sizeBytes)}`,
    state:
      item.status === 'complete'
        ? { label: 'Downloaded', tone: 'brand' }
        : downloadStatusDetails[item.status],
    quality: facts.quality,
    importResult: result && { ...importStatusDetails[result.status] },
    languageCheck: languageCheckOf(item, check),
    verdict,
    languageMatch: verdict && (passed ? 'match' : 'no_match'),
    error: item.error ?? result?.error,
    canRetryImport: result?.status === 'failed',
    retry,
  };
};
