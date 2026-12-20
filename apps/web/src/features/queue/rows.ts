import type { QueueItem } from '@arrhub/contracts';
import { formatBytes, formatPercent } from './format';
import { type QueueStatus, queueStatus, transferText } from './status';
import type { LanguageCheck } from './queue-store';

/** A download with everything the cards and the table show about it. */
export interface QueueRow {
  item: QueueItem;
  status: QueueStatus;
  percent: string;
  /** Such as 1.2 GB of 3.4 GB, or just the size once it is all there. */
  size: string;
  speed: string | undefined;
  posterUrl: string | undefined;
}

export const toRow = (
  item: QueueItem,
  check: LanguageCheck | undefined,
  posterUrl: string | undefined,
): QueueRow => {
  const status = queueStatus(item, check);
  const done = item.downloadedBytes >= item.sizeBytes;
  return {
    item,
    status,
    percent: formatPercent(item.progress),
    size: done
      ? formatBytes(item.sizeBytes)
      : `${formatBytes(item.downloadedBytes)} of ${formatBytes(item.sizeBytes)}`,
    speed: transferText(item),
    posterUrl,
  };
};
