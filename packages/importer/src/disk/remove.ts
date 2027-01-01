// Removes library files the user chose to let go: one a later import replaced, or any by its age.
import { copyFile, lstat, mkdir, realpath, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { RemovedFile } from '@arrhub/contracts';
import { strictlyInside } from '../paths.js';

/** Why a file wasn't removed, with a message to show. */
export class CleanupError extends Error {
  override readonly name = 'CleanupError';

  constructor(
    readonly kind: 'not_found' | 'not_allowed' | 'needs_confirmation',
    message: string,
  ) {
    super(message);
  }
}

export interface RemoveFileOptions {
  /** Only files these accept are removed: ArrHub's database must know the file as superseded. */
  isSuperseded: (path: string) => boolean | Promise<boolean>;
  /** Nothing outside them is touched. */
  mediaRoots: readonly string[];
  /** Where removed files go, keeping their path below the media root. Without one, they are deleted. */
  recycleFolder?: string | undefined;
  /** Without a recycle folder, nothing is deleted unless this is true. */
  deletePermanently?: boolean | undefined;
}

const realRoots = async (roots: readonly string[]): Promise<string[]> =>
  (
    await Promise.all(
      roots.map(async (root) => {
        try {
          return [await realpath(root)];
        } catch {
          return [];
        }
      }),
    )
  ).flat();

/** A path in the recycle folder that isn't taken yet. */
const freePath = async (path: string): Promise<string> => {
  for (let attempt = 0; ; attempt += 1) {
    const candidate = attempt === 0 ? path : `${path}.${String(attempt)}`;
    try {
      await lstat(candidate);
    } catch {
      return candidate;
    }
  }
};

/** Moves a file, copying it when the recycle folder is on another disk. */
const move = async (from: string, to: string): Promise<void> => {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await copyFile(from, to);
    await rm(from);
  }
};

/**
 * The plain file at a path, links followed, and the media root it is inside. Refuses anything else,
 * so a wrong path can't remove something outside the library.
 */
const fileInRoots = async (path: string, mediaRoots: readonly string[]) => {
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new CleanupError('not_found', 'The file is no longer there');
  }
  const roots = await realRoots(mediaRoots);
  const root = roots.find((one) => strictlyInside(one, real));
  if (root === undefined) {
    throw new CleanupError(
      'not_allowed',
      'The file is not inside a media root, so it is left alone',
    );
  }
  const found = await lstat(real);
  if (!found.isFile()) throw new CleanupError('not_allowed', 'Only a plain file can be removed');
  const freedBytes = found.nlink > 1 ? 0 : found.size;
  return { real, root, freedBytes };
};

/**
 * Removes a library file that a later import replaced: into the recycle folder when there is one,
 * otherwise deleted for good, which `deletePermanently` must confirm. Refuses a file the database
 * doesn't know as superseded, anything that isn't a plain file, and anything outside the media
 * roots, links followed.
 */
export async function removeSupersededFile(
  path: string,
  { isSuperseded, mediaRoots, recycleFolder, deletePermanently }: RemoveFileOptions,
): Promise<RemovedFile> {
  if (!isAbsolute(path)) throw new CleanupError('not_allowed', 'The path must be a whole path');
  if (!(await isSuperseded(path))) {
    throw new CleanupError(
      'not_found',
      'ArrHub does not know that file as one a later import replaced',
    );
  }
  const { real, root, freedBytes } = await fileInRoots(path, mediaRoots);

  if (recycleFolder !== undefined) {
    const bin = resolve(recycleFolder);
    if (strictlyInside(bin, real)) {
      throw new CleanupError('not_allowed', 'The file is already in the recycle folder');
    }
    const to = await freePath(join(bin, relative(root, real)));
    await move(real, to);
    return { path, outcome: 'recycled', recycledTo: to, freedBytes };
  }
  if (deletePermanently !== true) {
    throw new CleanupError(
      'needs_confirmation',
      'There is no recycle folder, so the file would be deleted for good. Send deletePermanently: true to confirm',
    );
  }
  await rm(real);
  return { path, outcome: 'deleted', freedBytes };
}

/**
 * Deletes a library file for good, and its folder if that leaves it empty, but never a media root or
 * a folder in `keepFolders`. Returns the bytes freed: none while another name shares the data.
 */
export async function deleteLibraryFile(
  path: string,
  {
    mediaRoots,
    keepFolders = [],
  }: { mediaRoots: readonly string[]; keepFolders?: readonly string[] },
): Promise<number> {
  if (!isAbsolute(path)) throw new CleanupError('not_allowed', 'The path must be a whole path');
  const { real, freedBytes } = await fileInRoots(path, mediaRoots);
  await rm(real);
  const folder = dirname(real);
  const keep = await realRoots([...mediaRoots, ...keepFolders]);
  // Fails, as it should, while the folder still holds something.
  if (!keep.includes(folder)) await rmdir(folder).catch(() => undefined);
  return freedBytes;
}
