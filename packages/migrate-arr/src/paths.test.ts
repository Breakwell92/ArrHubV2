import { describe, expect, it } from 'vitest';
import { inside, mapPath } from './paths.js';

describe('mapPath', () => {
  const mappings = [
    { from: '/data', to: '/srv' },
    { from: '/data/media/movies/', to: '/mnt/films' },
  ];

  it('uses the longest matching start, and only whole folders', () => {
    expect(mapPath('/data/media/movies/Dune (2024)', mappings)).toBe('/mnt/films/Dune (2024)');
    expect(mapPath('/data/media/tv', mappings)).toBe('/srv/media/tv');
    expect(mapPath('/database', mappings)).toBe('/database');
    expect(mapPath('/data', mappings)).toBe('/srv');
  });

  it('keeps a path that matches nothing', () => {
    expect(mapPath('/elsewhere/film.mkv', mappings)).toBe('/elsewhere/film.mkv');
  });

  it('writes Windows paths with backslashes', () => {
    expect(mapPath('/data/media/tv/Show', [{ from: '/data', to: 'D:\\Media' }])).toBe(
      'D:\\Media\\media\\tv\\Show',
    );
  });
});

describe('inside', () => {
  it('knows a folder from its neighbours', () => {
    expect(inside('/media', '/media/films')).toBe(true);
    expect(inside('/media', '/media')).toBe(true);
    expect(inside('/media', '/media-other')).toBe(false);
    expect(inside('/media', '/media/../etc')).toBe(false);
  });
});
