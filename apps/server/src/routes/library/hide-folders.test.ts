import type { MediaFile } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import { hideFolders } from './hide-folders.js';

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
