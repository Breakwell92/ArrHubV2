import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

export type Placed = 'hardlink' | 'copy' | 'existing';

/** The file system calls that differ between disks, so a test can stand in another disk. */
export interface FileSystem {
  link(source: string, destination: string): Promise<void>;
}

// A hard link can't cross disks (EXDEV, also between Windows volumes), and some file systems,
// such as FAT or some network shares, don't have them.
const noLinks = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK']);

const codeOf = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

const sameFile = async (a: string, b: string): Promise<boolean> => {
  const [left, right] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]);
  return left.dev === right.dev && left.ino === right.ino;
};

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/**
 * Puts a file into the library as a hard link, or as a copy when it can't link, and replaces
 * what was at the destination. The source is never changed, so the torrent keeps seeding.
 */
export const placeFile = async (
  source: string,
  destination: string,
  fileSystem: FileSystem = { link },
): Promise<Placed> => {
  await mkdir(dirname(destination), { recursive: true });
  if ((await exists(destination)) && (await sameFile(source, destination))) return 'existing';
  // Beside the destination, so the rename stays on one disk and the swap is all or nothing.
  const partial = `${destination}.${randomUUID().slice(0, 8)}.partial`;
  try {
    let placed: Placed = 'hardlink';
    try {
      await fileSystem.link(source, partial);
    } catch (error) {
      if (!noLinks.has(String(codeOf(error)))) throw error;
      await copyFile(source, partial, constants.COPYFILE_EXCL);
      placed = 'copy';
    }
    await rename(partial, destination);
    return placed;
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
};
