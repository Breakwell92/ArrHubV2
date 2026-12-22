import { isAbsolute, relative, resolve } from 'node:path';

export interface FolderMapping {
  from: string;
  to: string;
}

const tidy = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/, '');

/** The path this server sees for one of the apps' paths: the longest matching start wins. */
export const mapPath = (path: string, mappings: readonly FolderMapping[]): string => {
  const source = tidy(path);
  const [best] = mappings
    .map(({ from, to }) => ({ from: tidy(from), to }))
    .filter(({ from }) => source === from || source.startsWith(`${from}/`))
    .sort((left, right) => right.from.length - left.from.length);
  if (!best) return path;
  const to = best.to.replace(/[\\/]+$/, '');
  const rest = source.slice(best.from.length);
  return to + (to.includes('\\') && !to.includes('/') ? rest.replaceAll('/', '\\') : rest);
};

/** Whether a path is the root or somewhere inside it. */
export const inside = (root: string, path: string): boolean => {
  const between = relative(resolve(root), resolve(path));
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
};

/** Whether a path is somewhere inside the root, and not the root itself. */
export const strictlyInside = (root: string, path: string): boolean =>
  inside(root, path) && resolve(root) !== resolve(path);
