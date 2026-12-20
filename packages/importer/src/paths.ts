import { isAbsolute, join, normalize, relative, resolve } from 'node:path';

/** For when the download client sees the same files under another path. */
export interface PathMapping {
  downloadClientPath: string;
  serverPath: string;
}

const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean);
// A path from a Windows client compares without case, as Windows does.
const isWindowsPath = (path: string) => /^[a-z]:|\\/i.test(path);

/**
 * Turns a path as the download client sees it into one this server can open. The longest mapping
 * that matches wins. A path no mapping matches is taken as it is.
 */
export const mapPath = (clientPath: string, mappings: readonly PathMapping[]): string => {
  const path = parts(clientPath);
  const sorted = mappings.toSorted(
    (a, b) => parts(b.downloadClientPath).length - parts(a.downloadClientPath).length,
  );
  for (const { downloadClientPath, serverPath } of sorted) {
    const prefix = parts(downloadClientPath);
    const fold = (part: string) => (isWindowsPath(downloadClientPath) ? part.toLowerCase() : part);
    if (prefix.length > path.length) continue;
    if (prefix.every((part, index) => fold(part) === fold(path[index] ?? ''))) {
      return join(serverPath, ...path.slice(prefix.length));
    }
  }
  return normalize(clientPath);
};

/** Whether a path is the folder or somewhere inside it. */
export const inside = (folder: string, path: string): boolean => {
  const between = relative(resolve(folder), resolve(path));
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
};

/** Whether a path is somewhere inside the folder, and not the folder itself. */
export const strictlyInside = (folder: string, path: string): boolean =>
  inside(folder, path) && resolve(folder) !== resolve(path);
