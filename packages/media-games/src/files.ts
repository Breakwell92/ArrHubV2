import type { FileEntry, ImportFile } from '@arrhub/contracts';

// Left behind by the uploader or the operating system, never part of a game.
const JUNK_NAMES = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);
const JUNK_EXTENSIONS = new Set(['url', 'lnk', 'website', 'torrent', 'part', '!qb']);
const SAMPLE_FOLDERS = new Set(['sample', 'samples']);

const extensionOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();

const isJunk = (path: string) => {
  const parts = path.split('/');
  const name = (parts.at(-1) ?? '').toLowerCase();
  const extension = extensionOf(name);
  return (
    JUNK_NAMES.has(name) ||
    (extension !== undefined && JUNK_EXTENSIONS.has(extension)) ||
    parts.slice(0, -1).some((folder) => SAMPLE_FOLDERS.has(folder.toLowerCase()))
  );
};

/**
 * Every file of the release as it was released: archives and their parts, ROMs and disc images,
 * installers, and the NFO and SFV that go with them. Only links, leftovers and samples are left.
 */
export function selectGameFiles(files: readonly FileEntry[]): ImportFile[] {
  return files.filter(({ path }) => !isJunk(path)).map((file) => ({ file, episodes: [] }));
}
