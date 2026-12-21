import { describe, expect, it } from 'vitest';
import {
  commonFolder,
  existingRealPath,
  linkBreakMessage,
  linkBreaks,
  mountOf,
  parseMountInfo,
} from './mounts.js';

// What the media server's service sees with --media "/mnt/Backups/Movies": the disk, and the
// library folder mounted again on its own by ReadWritePaths.
const serviceMounts = [
  '24 1 8:2 / / ro,relatime shared:1 - ext4 /dev/sdc2 rw',
  '30 24 8:52 / /mnt/Backups ro,relatime shared:9 - ext4 /dev/sdd4 rw',
  '31 24 8:52 /Movies /mnt/Backups/Movies rw,relatime shared:9 - ext4 /dev/sdd4 rw',
  '32 24 8:52 /TV\\040Shows /mnt/Backups/TV\\040Shows rw,relatime shared:9 - ext4 /dev/sdd4 rw',
  '40 24 8:17 / /mnt/Media rw,relatime shared:10 - ext4 /dev/sdb1 rw',
  '',
].join('\n');

describe('parseMountInfo', () => {
  it('reads the id, device and mount point, with escapes undone', () => {
    const mounts = parseMountInfo(serviceMounts);
    expect(mounts).toHaveLength(5);
    expect(mounts[3]).toEqual({ id: '32', device: '8:52', mountPoint: '/mnt/Backups/TV Shows' });
  });

  it('skips lines it cannot read', () => {
    expect(parseMountInfo('nonsense\n\n1 2 3')).toEqual([]);
  });
});

describe('mountOf', () => {
  const mounts = parseMountInfo(serviceMounts);

  it('picks the deepest mount point that holds the path', () => {
    expect(mountOf('/mnt/Backups/Movies/Film (2020)', mounts)?.id).toBe('31');
    expect(mountOf('/mnt/Backups/Downloads', mounts)?.id).toBe('30');
    expect(mountOf('/mnt/Backups', mounts)?.id).toBe('30');
    expect(mountOf('/srv', mounts)?.id).toBe('24');
  });

  it('does not take a folder that only starts the same way', () => {
    expect(mountOf('/mnt/Backups/Movies2', mounts)?.id).toBe('30');
  });

  it('takes the later of two mounts on one point', () => {
    const stacked = parseMountInfo(
      `${serviceMounts}50 30 8:52 /Movies /mnt/Backups/Movies rw - x y z`,
    );
    expect(mountOf('/mnt/Backups/Movies', stacked)?.id).toBe('50');
  });
});

describe('linkBreaks', () => {
  const mounts = parseMountInfo(serviceMounts);

  it('finds a library folder mounted apart from the downloads on the same disk', () => {
    const breaks = linkBreaks(
      ['/mnt/Backups/Downloads'],
      [
        { path: '/mnt/Backups/Movies', label: 'film' },
        { path: '/mnt/Backups/TV Shows', label: 'series' },
      ],
      mounts,
    );
    expect(breaks).toEqual([
      {
        download: '/mnt/Backups/Downloads',
        library: '/mnt/Backups/Movies',
        label: 'film',
        sameDisk: true,
      },
      {
        download: '/mnt/Backups/Downloads',
        library: '/mnt/Backups/TV Shows',
        label: 'series',
        sameDisk: true,
      },
    ]);
  });

  it('finds none when one mount holds both, as with --media /mnt/Backups', () => {
    const whole = parseMountInfo(serviceMounts.split('\n').slice(0, 2).join('\n'));
    const breaks = linkBreaks(
      ['/mnt/Backups/Downloads'],
      [{ path: '/mnt/Backups/Movies', label: 'film' }],
      [...whole, ...parseMountInfo('30 24 8:52 / /mnt/Backups rw - ext4 /dev/sdd4 rw')],
    );
    expect(breaks).toEqual([]);
  });

  it('says when the disks differ', () => {
    const [found] = linkBreaks(
      ['/mnt/Media/Downloads'],
      [{ path: '/mnt/Backups/Movies', label: 'film' }],
      mounts,
    );
    expect(found?.sameDisk).toBe(false);
  });
});

describe('linkBreakMessage', () => {
  it('names both folders and the --media folder that holds them', () => {
    const message = linkBreakMessage([
      {
        download: '/mnt/Backups/Downloads',
        library: '/mnt/Backups/Movies',
        label: 'film',
        sameDisk: true,
      },
      {
        download: '/mnt/Backups/Downloads',
        library: '/mnt/Backups/TV Shows',
        label: 'series',
        sameDisk: true,
      },
    ]);
    expect(message).toMatch(/^Downloads will be copied, not hard-linked/);
    expect(message).toContain('/mnt/Backups/Downloads and the film folder /mnt/Backups/Movies');
    expect(message).toContain('--media /mnt/Backups,');
    expect(message).toContain('1 more pair(s)');
  });

  it('never suggests the whole system, and quotes a folder with spaces', () => {
    const root = linkBreakMessage([
      { download: '/srv/downloads', library: '/var/media', label: 'film', sameDisk: true },
    ]);
    expect(root).not.toContain('--media /');
    expect(root).toContain('in one folder');
    const spaced = linkBreakMessage([
      {
        download: '/mnt/My Disk/Downloads',
        library: '/mnt/My Disk/Movies',
        label: 'film',
        sameDisk: true,
      },
    ]);
    expect(spaced).toContain('--media "/mnt/My Disk"');
  });

  it('suggests the same disk when the disks differ', () => {
    const message = linkBreakMessage([
      { download: '/a/Downloads', library: '/b/Movies', label: 'film', sameDisk: false },
    ]);
    expect(message).toContain('are on different disks');
    expect(message).not.toContain('--media');
  });

  it('says nothing when there is no break', () => {
    expect(linkBreakMessage([])).toBeUndefined();
  });
});

describe('commonFolder', () => {
  it('is the deepest folder holding both', () => {
    expect(commonFolder('/mnt/Backups/Downloads', '/mnt/Backups/TV Shows')).toBe('/mnt/Backups');
    expect(commonFolder('/srv/a', '/mnt/b')).toBe('/');
  });
});

describe('existingRealPath', () => {
  const real = (path: string) => {
    if (path === '/link') return Promise.resolve('/mnt/Backups');
    if (path.startsWith('/link/')) return Promise.reject(new Error('ENOENT'));
    return Promise.resolve(path);
  };

  it('follows the nearest parent that exists', async () => {
    expect(await existingRealPath('/link/Movies/New', real)).toBe('/mnt/Backups/Movies/New');
    expect(await existingRealPath('/link', real)).toBe('/mnt/Backups');
  });
});
