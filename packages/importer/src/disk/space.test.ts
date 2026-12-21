import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  diskWarningBytes,
  downloadFolders,
  foldersWithRoles,
  formatBytes,
  lowSpaceMessage,
  markLow,
} from './space.js';

const gb = 1024 ** 3;

describe('the disk space warning', () => {
  it('is 20 GB unless the settings say otherwise, and 0 turns it off', () => {
    expect(diskWarningBytes(undefined)).toBe(20 * gb);
    expect(diskWarningBytes(50)).toBe(50 * gb);
    expect(diskWarningBytes(0.5)).toBe(gb / 2);
    expect(diskWarningBytes(0)).toBe(0);
  });

  it('marks a disk low only below the threshold', () => {
    const disks = [
      { path: '/media', freeBytes: 19 * gb, totalBytes: 4000 * gb },
      { path: '/downloads', freeBytes: 20 * gb, totalBytes: 4000 * gb },
      // A disk that reports no size, such as some network shares.
      { path: '/share', freeBytes: 0, totalBytes: 0 },
    ];
    expect(markLow(disks, 20 * gb).map(({ low }) => low)).toEqual([true, false, false]);
    expect(markLow(disks, 0).map(({ low }) => low)).toEqual([false, false, false]);
  });

  it('says which disks are low, and nothing when none is', () => {
    const disks = [
      { path: '/media', role: 'media' as const, freeBytes: 12.34 * gb, totalBytes: 4000 * gb },
      { path: '/data', freeBytes: 500 * gb, totalBytes: 4000 * gb },
    ];
    expect(lowSpaceMessage(disks, 20 * gb)).toBe(
      'Disk space is below 20 GB: /media (media) has 12.3 GB free. The cleanup suggestions show what could go.',
    );
    expect(lowSpaceMessage(disks, 10 * gb)).toBeUndefined();
    expect(lowSpaceMessage(disks, 0)).toBeUndefined();
  });

  it('writes sizes as people read them', () => {
    expect([0, 1023, 1024, 1536 * 1024, 150 * gb, 3 * 1024 * gb].map(formatBytes)).toEqual([
      '0 B',
      '1023 B',
      '1 KB',
      '1.5 MB',
      '150 GB',
      '3 TB',
    ]);
  });
});

describe('the folders to watch', () => {
  it('finds the download folders from where each download is', () => {
    const saved = join('/srv', 'torrents');
    expect(
      downloadFolders([
        { downloadPath: join(saved, 'Heat.1995.1080p') },
        { downloadPath: join(saved, 'Alien.1979.mkv') },
        { downloadPath: undefined },
      ]),
    ).toEqual([saved]);
  });

  it('names each folder once, a media folder first', () => {
    expect(
      foldersWithRoles({ media: ['/srv'], downloads: ['/srv', '/dl'], data: ['/data', '/dl'] }),
    ).toEqual([
      { path: '/srv', role: 'media' },
      { path: '/dl', role: 'downloads' },
      { path: '/data', role: 'data' },
    ]);
  });
});
