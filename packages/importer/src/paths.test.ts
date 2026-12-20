import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inside, mapPath, strictlyInside } from './paths.js';

const local = resolve('/srv/media/downloads');

describe('mapPath', () => {
  it('swaps the longest matching prefix', () => {
    const mappings = [
      { downloadClientPath: '/data', serverPath: resolve('/elsewhere') },
      { downloadClientPath: '/data/torrents/', serverPath: local },
    ];
    expect(mapPath('/data/torrents/Film (2020)/film.mkv', mappings)).toBe(
      join(local, 'Film (2020)', 'film.mkv'),
    );
    expect(mapPath('/data/other', mappings)).toBe(join(resolve('/elsewhere'), 'other'));
  });

  it('matches whole folders only', () => {
    const mappings = [{ downloadClientPath: '/data/torrents', serverPath: local }];
    expect(mapPath('/data/torrents2/a.mkv', mappings)).not.toContain(local);
  });

  it('reads a Windows client path without case', () => {
    const mappings = [{ downloadClientPath: 'D:\\Torrents', serverPath: local }];
    expect(mapPath('d:\\torrents\\Show\\e01.mkv', mappings)).toBe(join(local, 'Show', 'e01.mkv'));
  });

  it('keeps a path no mapping matches', () => {
    expect(mapPath(join(local, 'a.mkv'), [])).toBe(join(local, 'a.mkv'));
  });
});

describe('inside', () => {
  it('tells a path inside a folder from one beside it', () => {
    expect(inside(local, join(local, 'a', 'b.mkv'))).toBe(true);
    expect(inside(local, local)).toBe(true);
    expect(strictlyInside(local, local)).toBe(false);
    expect(inside(local, join(local, '..', 'downloads2', 'a.mkv'))).toBe(false);
    expect(inside(local, join(local, 'a', '..', '..', 'x'))).toBe(false);
  });
});
