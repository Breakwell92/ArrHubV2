import type { ImportResult, MediaFile, QueueItem, ServerEvent } from '@arrhub/contracts';
import type { FastifyRequest } from 'fastify';
import { roleHere } from '../../auth/auth.js';
import { invalid } from './kind.js';

/*
 * Where things are on the server is no business of a member's. They see file names, never folders,
 * and can't choose a folder either.
 */

const nameOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? '';

const hidePaths = (files: readonly MediaFile[]): MediaFile[] =>
  files.map((file) => ({ ...file, path: nameOf(file.path) }));

interface Kept {
  rootFolder?: string | undefined;
  folder?: string | null | undefined;
  files?: MediaFile[];
}

/** A title or artist without where the server keeps it. */
export const hideFolders = <T extends Kept>(kept: T): T => {
  const shown = { ...kept, ...(kept.files && { files: hidePaths(kept.files) }) };
  delete shown.rootFolder;
  delete shown.folder;
  return shown;
};

/** The title or artist as whoever sent the request may see it. */
export const shownTo = <T extends Kept>(request: FastifyRequest, kept: T): T =>
  roleHere(request) === 'admin' ? kept : hideFolders(kept);

/** Refuses a member who names a folder. Theirs goes in the media type's usual one. */
export const refuseFolders = (
  request: FastifyRequest,
  body: Pick<Kept, 'rootFolder' | 'folder'>,
): void => {
  if (roleHere(request) === 'admin') return;
  for (const name of ['rootFolder', 'folder'] as const) {
    if (body[name] !== undefined) invalid(`body.${name}`, 'only an admin can choose a folder');
  }
};

/** An error's text, unless it names a folder. */
const hideFoldersIn = (error: string): string =>
  /(?:^|[\s"'`(:=])(?:\/|[A-Za-z]:[\\/]|\\\\)[^\s/\\]/.test(error)
    ? 'Something went wrong on the server. An admin can see what.'
    : error;

const hideImport = (result: ImportResult): ImportResult => ({
  ...result,
  files: result.files.map((file) => ({
    ...file,
    sourcePath: nameOf(file.sourcePath),
    destinationPath: nameOf(file.destinationPath),
  })),
  ...(result.error !== undefined && { error: hideFoldersIn(result.error) }),
});

/** A download without where the server keeps it. */
export const hideDownload = (item: QueueItem): QueueItem => {
  const shown = {
    ...item,
    ...(item.error !== undefined && { error: hideFoldersIn(item.error) }),
    ...(item.importResult && { importResult: hideImport(item.importResult) }),
  };
  delete shown.downloadPath;
  return shown;
};

/** An event as a member may hear it. */
export const hideFoldersInEvent = (event: ServerEvent): ServerEvent => {
  if (event.type === 'queue_progress') return { ...event, items: event.items.map(hideDownload) };
  if (event.type === 'import_done') return { ...event, result: hideImport(event.result) };
  return event;
};
