// mountinfo is Linux only, so these are POSIX paths on any computer, including in tests on Windows.
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path/posix';

/** One line of `/proc/self/mountinfo`. */
export interface Mount {
  id: string;
  /** The device, as `major:minor`. Two mounts of one disk share it. */
  device: string;
  mountPoint: string;
}

// mountinfo writes a space, tab, newline and backslash in a path as an octal escape, such as \040.
const unescape = (field: string) =>
  field.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)));

/** The mounts in a `/proc/self/mountinfo` text. Lines it can't read are left out. */
export const parseMountInfo = (text: string): Mount[] =>
  text.split('\n').flatMap((line) => {
    const [id, , device, , mountPoint] = line.split(' ');
    if (!id || !device?.includes(':') || !mountPoint?.startsWith('/')) return [];
    return [{ id, device, mountPoint: unescape(mountPoint) }];
  });

const within = (folder: string, path: string) => {
  const between = relative(folder, path);
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
};

/** The mount a path is on: the last mounted of the deepest mount points that hold it. */
export const mountOf = (path: string, mounts: readonly Mount[]): Mount | undefined => {
  let best: Mount | undefined;
  for (const mount of mounts) {
    if (!within(mount.mountPoint, path)) continue;
    if (!best || mount.mountPoint.length >= best.mountPoint.length) best = mount;
  }
  return best;
};

/** The real path of a folder, or of its nearest parent that exists, as links and mounts see it. */
export const existingRealPath = async (
  path: string,
  realpath: (path: string) => Promise<string>,
): Promise<string> => {
  let current = resolve(path);
  for (;;) {
    try {
      const real = await realpath(current);
      return current === resolve(path) ? real : resolve(real, relative(current, resolve(path)));
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      current = parent;
    }
  }
};

export interface LinkBreak {
  download: string;
  library: string;
  /** What the library folder is for, such as film. */
  label: string;
  /** Both are on one disk, but mounted apart, as a service's own folders are. */
  sameDisk: boolean;
}

/**
 * Each download folder and library folder that are on different mounts, so a hard link between them
 * fails and the importer copies instead. Paths must already be real paths.
 */
export const linkBreaks = (
  downloads: readonly string[],
  libraries: readonly { path: string; label: string }[],
  mounts: readonly Mount[],
): LinkBreak[] =>
  downloads.flatMap((download) => {
    const from = mountOf(download, mounts);
    if (!from) return [];
    return libraries.flatMap(({ path, label }) => {
      const to = mountOf(path, mounts);
      if (!to || to.id === from.id) return [];
      return [{ download, library: path, label, sameDisk: to.device === from.device }];
    });
  });

/** The deepest folder that holds both paths. */
export const commonFolder = (a: string, b: string): string => {
  const left = a.split(sep);
  const right = b.split(sep);
  let shared = 0;
  while (shared < left.length && left[shared] === right[shared]) shared += 1;
  return left.slice(0, shared).join(sep) || sep;
};

/** The Needs attention message for the first break, and how many more there are. */
export const linkBreakMessage = (breaks: readonly LinkBreak[]): string | undefined => {
  const [first] = breaks;
  if (!first) return undefined;
  const { download, library, label, sameDisk } = first;
  const what = `Downloads will be copied, not hard-linked, so each takes twice the space: ${download} and the ${label} folder ${library}`;
  const common = commonFolder(download, library);
  const shell = /^[\w./-]+$/.test(common) ? common : `"${common}"`;
  // The whole system is never a --media folder: the service could then write anywhere.
  const fix = !sameDisk
    ? ' are on different disks. Download to a folder on the same disk as the library to save the space.'
    : common === '/'
      ? ' are on the same disk, but ArrHub sees them as separate mounts. Keep the downloads and the library in one folder, give the install that folder as its one --media folder, and run install.sh again.'
      : ` are on the same disk, but ArrHub sees them as separate mounts. If they are separate --media folders, give the install one that holds both, such as --media ${shell}, and run install.sh again.`;
  const more = breaks.length > 1 ? ` ${String(breaks.length - 1)} more pair(s) are the same.` : '';
  return what + fix + more;
};
