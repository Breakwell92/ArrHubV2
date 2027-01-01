import type { LibraryFile } from '@arrhub/contracts';
import { formatBytes } from '@/features/library/format';
import type { DeletedFiles } from './health-store';

export const countFiles = (count: number): string =>
  count === 1 ? '1 file' : `${count.toLocaleString()} files`;

export const reclaimableOf = (files: readonly LibraryFile[]): number =>
  files.reduce((sum, { reclaimableBytes }) => sum + reclaimableBytes, 0);

/** What a delete did, in a sentence or two. */
export const describeDeleted = ({ ids, failed, freedBytes }: DeletedFiles): string =>
  [
    ids.length > 0 &&
      `Deleted ${countFiles(ids.length)}, freeing about ${formatBytes(freedBytes)}.`,
    failed.length > 0 &&
      `${countFiles(failed.length)} could not be deleted: ${failed[0]?.message ?? ''}.`,
  ]
    .filter(Boolean)
    .join(' ');
