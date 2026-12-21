import { statfs } from 'node:fs/promises';
import type { DiskSpace } from '@arrhub/contracts';

/** Free and total space for each folder. A folder that can't be read, such as one not made yet, is left out. */
export const measureDisks = async (paths: readonly string[]): Promise<DiskSpace[]> => {
  const measured = await Promise.all(
    [...new Set(paths)].map(async (path) => {
      try {
        const { bsize, blocks, bavail } = await statfs(path);
        return [{ path, freeBytes: bavail * bsize, totalBytes: blocks * bsize }];
      } catch {
        return [];
      }
    }),
  );
  return measured.flat();
};
