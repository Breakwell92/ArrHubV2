import type { FileEntry, ImportFile } from '@arrhub/contracts';

const VIDEO = new Set([
  'avi',
  'divx',
  'flv',
  'm2ts',
  'm4v',
  'mkv',
  'mov',
  'mp4',
  'mpeg',
  'mpg',
  'ogm',
  'ts',
  'webm',
  'wmv',
]);

// Folders that hold extras, as Plex, Jellyfin and most releases name them.
const EXTRA_FOLDERS = new Set([
  'behind the scenes',
  'deleted scenes',
  'extras',
  'featurettes',
  'interviews',
  'other',
  'sample',
  'samples',
  'scenes',
  'shorts',
  'trailers',
]);
const EXTRA_NAME =
  /(?:^|[-_. ])sample(?:[-_. ]|$)|-(?:behindthescenes|deleted|featurette|interview|other|scene|short|trailer)$/i;

const extensionOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();

const isExtra = (path: string) => {
  const parts = path.split('/');
  const name = parts.at(-1) ?? '';
  return (
    parts.slice(0, -1).some((folder) => EXTRA_FOLDERS.has(folder.toLowerCase())) ||
    EXTRA_NAME.test(name.replace(/\.[^.]+$/, ''))
  );
};

/** The film itself: the largest video that isn't a sample or an extra. Empty when there is none. */
export function selectFilmFiles(files: readonly FileEntry[]): ImportFile[] {
  const videos = files.filter(({ path }) => {
    const extension = extensionOf(path);
    return extension !== undefined && VIDEO.has(extension) && !isExtra(path);
  });
  const largest = videos.reduce<FileEntry | undefined>(
    (best, file) => (best === undefined || file.sizeBytes > best.sizeBytes ? file : best),
    undefined,
  );
  return largest === undefined ? [] : [{ file: largest, episodes: [] }];
}
