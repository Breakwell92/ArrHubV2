import type { MediaFile, QueueItem } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import { hideDownload, hideFolders } from './hide-folders.js';

type Kept = { rootFolder: string; folder: string; files: MediaFile[] };

it('keeps names and leaves out folders', () => {
  const title = {
    title: 'Alien',
    rootFolder: '/mnt/media',
    folder: '/mnt/media/Alien',
    files: [{ path: '/mnt/media/Alien/Alien.mkv' }, { path: 'C:\\media\\Alien.mkv' }],
  } as unknown as Kept;
  expect(hideFolders(title)).toEqual({
    title: 'Alien',
    files: [{ path: 'Alien.mkv' }, { path: 'Alien.mkv' }],
  });
});

it.each([
  ['The torrent has no video files', 'The torrent has no video files'],
  ["ENOSPC: no space left, copyfile '/mnt/media/a b.mkv'", undefined],
  ['Could not read C:\\media\\a.mkv', undefined],
  ['Wanted 24/7, 1080p/x265', 'Wanted 24/7, 1080p/x265'],
])('keeps an error only when it names no folder: %s', (error, kept) => {
  const item = {
    torrentName: 'Alien',
    downloadPath: '/mnt/downloads/Alien',
    error,
    importResult: {
      files: [{ sourcePath: '/mnt/downloads/a.mkv', destinationPath: '/mnt/media/a.mkv' }],
      error,
    },
  } as unknown as QueueItem;
  const shown = kept ?? 'Something went wrong on the server. An admin can see what.';
  expect(hideDownload(item)).toEqual({
    torrentName: 'Alien',
    error: shown,
    importResult: { files: [{ sourcePath: 'a.mkv', destinationPath: 'a.mkv' }], error: shown },
  });
});
