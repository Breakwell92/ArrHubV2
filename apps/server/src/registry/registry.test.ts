import { createFakeMediaTypeModule } from '@arrhub/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { Registry } from './registry.js';

describe('Registry', () => {
  it('finds a module by its id, until it is removed', () => {
    const { mediaTypes } = new Registry();
    const film = createFakeMediaTypeModule({ id: 'film' });
    const anime = createFakeMediaTypeModule({ id: 'anime' });
    mediaTypes.register(film);
    mediaTypes.register(anime);
    expect(mediaTypes.get('film')).toBe(film);
    expect(mediaTypes.get('series')).toBeUndefined();
    expect(mediaTypes.list()).toEqual([film, anime]);
    expect(mediaTypes.remove('film')).toBe(true);
    expect(mediaTypes.remove('film')).toBe(false);
    expect(mediaTypes.list()).toEqual([anime]);
  });

  it('refuses a second module with the same id', () => {
    const { mediaTypes } = new Registry();
    mediaTypes.register(createFakeMediaTypeModule());
    expect(() => {
      mediaTypes.register(createFakeMediaTypeModule());
    }).toThrow('There is already a media module for film');
  });
});
