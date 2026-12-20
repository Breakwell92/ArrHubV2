import type { Settings } from '@arrhub/contracts';

export type MediaFolder = Settings['mediaFolders'][number];
export type PathMapping = Settings['pathMappings'][number];

/** Why a path can't be used, or undefined. Paths are on the server, which may be Linux or Windows. */
export const pathProblem = (path: string): string | undefined => {
  const trimmed = path.trim();
  if (trimmed === '') return 'Give a path.';
  if (!trimmed.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(trimmed) && !trimmed.startsWith('\\\\')) {
    return 'Give the whole path, such as /media/films.';
  }
  return undefined;
};

/** Makes one folder the first of its media type, which makes it the default. */
export const makeDefault = (folders: MediaFolder[], chosen: MediaFolder): MediaFolder[] => {
  const others = folders.filter((folder) => folder !== chosen);
  const firstOfType = others.findIndex((folder) => folder.mediaType === chosen.mediaType);
  if (firstOfType === -1) return [...others, chosen];
  return [...others.slice(0, firstOfType), chosen, ...others.slice(firstOfType)];
};

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** True when the two lists differ, ignoring spaces around paths. */
export const changedFrom = <T extends object>(edited: T[], saved: T[]) => !same(edited, saved);

export const trimFolders = (folders: MediaFolder[]): MediaFolder[] =>
  folders.map(({ mediaType, path }) => ({ mediaType, path: path.trim() }));

export const trimMappings = (mappings: PathMapping[]): PathMapping[] =>
  mappings.map(({ downloadClientPath, serverPath }) => ({
    downloadClientPath: downloadClientPath.trim(),
    serverPath: serverPath.trim(),
  }));
