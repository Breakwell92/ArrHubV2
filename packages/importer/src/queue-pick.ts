import type { DownloadItem, QueueItem } from '@arrhub/contracts';
import type { ImporterStore } from './ports.js';

/** Who picked a download's release and why, as the queue shows it, when the grab recorded it. */
export const queuePick = (
  store: Pick<ImporterStore, 'grabs' | 'picks'>,
  item: Pick<DownloadItem, 'grabId'>,
): Pick<QueueItem, 'pick'> => {
  const pickId = store.grabs.get(item.grabId)?.releasePickId;
  const pick = pickId && store.picks?.get(pickId);
  return pick ? { pick: { pickedBy: pick.pickedBy, reason: pick.reason } } : {};
};
