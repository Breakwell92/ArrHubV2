import { stat } from 'node:fs/promises';
import type {
  DeletedLibraryFiles,
  LibraryFile,
  MediaFile,
  MediaFileId,
  Title,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { CleanupError, deleteLibraryFile } from '@arrhub/importer';
import type { FeatureContext } from '../../app/feature.js';
import { gameDetailsOf } from '../library/games/details.js';
import { platformStates } from '../library/games/status.js';

/** How many files are read from the disk at once. */
const readsAtOnce = 32;

interface FileOnDisk {
  file: MediaFile;
  createdMs: number;
  sizeBytes: number;
  links: number;
}

/** What the disk says about a file. Undefined when it isn't there, or the disk isn't. */
const readFile = async (file: MediaFile): Promise<FileOnDisk | undefined> => {
  try {
    const found = await stat(file.path);
    if (!found.isFile()) return undefined;
    // Some file systems don't keep when a file was created, and then give 0.
    const createdMs = found.birthtimeMs > 0 ? found.birthtimeMs : found.mtimeMs;
    return { file, createdMs, sizeBytes: found.size, links: found.nlink };
  } catch {
    return undefined;
  }
};

/** One page of the library's files by when they were created. Files not on the disk are left out. */
export const listLibraryFiles = async (
  context: FeatureContext,
  { page, pageSize, sort }: { page: number; pageSize: number; sort: 'createdAt' | '-createdAt' },
): Promise<{ items: LibraryFile[]; total: number }> => {
  const { database } = context;
  const files = database.files.list();
  const found: FileOnDisk[] = [];
  for (let start = 0; start < files.length; start += readsAtOnce) {
    const read = await Promise.all(files.slice(start, start + readsAtOnce).map(readFile));
    found.push(...read.filter((one) => one !== undefined));
  }
  const direction = sort === 'createdAt' ? 1 : -1;
  // By path when created together, so pages don't overlap.
  found.sort(
    (a, b) =>
      direction * (a.createdMs - b.createdMs) ||
      (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0),
  );
  const shown = found.slice((page - 1) * pageSize, page * pageSize);

  const titles = new Map<Title['id'], Title>();
  for (const { file } of shown) {
    const title = titles.has(file.titleId) ? undefined : database.titles.get(file.titleId);
    if (title) titles.set(title.id, title);
  }
  const games = gameDetailsOf(context);
  await games.warm([...titles.values()]);

  return {
    items: shown.flatMap(({ file, createdMs, sizeBytes, links }) => {
      const title = titles.get(file.titleId);
      if (!title) return [];
      return [
        {
          id: file.id,
          titleId: title.id,
          titleName: games.fill(title).title,
          mediaType: title.mediaType,
          path: file.path,
          createdAt: new Date(createdMs).toISOString(),
          sizeBytes,
          reclaimableBytes: links > 1 ? 0 : sizeBytes,
        },
      ];
    }),
    total: found.length,
  };
};

/**
 * Forgets a deleted file, and stops looking for what it held, or the wanted search would download it
 * again. Only what no other file holds: a show's other episodes and new ones are still looked for.
 */
const forget = (database: Database, title: Title, file: MediaFile): void => {
  database.transaction(() => {
    const before = title.mediaType === 'game' ? platformStates(database, title) : [];
    database.files.delete(file.id);
    const left = database.files.listByTitle(title.id);

    const held = new Set(left.flatMap(({ episodeIds }) => episodeIds));
    const lost = file.episodeIds.filter((id) => !held.has(id));
    if (lost.length > 0) database.episodes.setMonitored(lost, false);

    if (title.mediaType === 'game' && before.length > 0) {
      const had = new Set(before.filter(({ hasFile }) => hasFile).map(({ platform }) => platform));
      const platforms = platformStates(database, title).map(({ platform, monitored, hasFile }) => ({
        platform,
        monitored: monitored && (hasFile || !had.has(platform)),
      }));
      database.gamePlatforms.set(title.id, platforms);
      if (platforms.some(({ monitored }) => monitored)) return;
    } else if (title.mediaType === 'series' || title.mediaType === 'anime') {
      return;
    } else if (title.mediaType !== 'music' && left.length > 0) {
      return;
    }
    // A film, a game or an album, which is looked for as a whole.
    database.titles.update(title.id, { monitored: false });
  });
};

/** Deletes each file for good. One that can't be deleted is reported, and the rest still go. */
export const deleteLibraryFiles = async (
  { database, config, log }: FeatureContext,
  fileIds: readonly MediaFileId[],
): Promise<DeletedLibraryFiles> => {
  const result: DeletedLibraryFiles = { deleted: [], failed: [], freedBytes: 0 };
  for (const id of new Set(fileIds)) {
    const file = database.files.get(id);
    const title = file && database.titles.get(file.titleId);
    if (!file || !title) {
      result.failed.push({ id, message: 'The file is no longer in the library' });
      continue;
    }
    try {
      result.freedBytes += await deleteLibraryFile(file.path, {
        mediaRoots: config.mediaRoots,
        keepFolders: title.rootFolder === undefined ? [] : [title.rootFolder],
      });
    } catch (error) {
      if (!(error instanceof CleanupError)) {
        log.warn({ err: error, path: file.path }, 'a library file could not be deleted');
      }
      const message =
        error instanceof CleanupError ? error.message : 'The server could not delete the file';
      result.failed.push({ id, message });
      continue;
    }
    forget(database, title, file);
    database.history.add({
      type: 'file_deleted',
      titleId: title.id,
      message: `Deleted: ${file.path}, to free disk space`,
    });
    log.info({ path: file.path }, 'a library file was deleted to free disk space');
    result.deleted.push(id);
  }
  return result;
};
