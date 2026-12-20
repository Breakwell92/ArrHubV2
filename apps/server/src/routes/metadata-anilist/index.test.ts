import type { MetadataProvider } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { Registry } from '../../registry/registry.js';
import { createTestApp } from '../../testing/app.js';
import { imagePath } from '../images/image-address.js';
import anilist from './index.js';

const start = async () => {
  let registry: Registry | undefined;
  const probe = defineFeature((context) => {
    registry = context.registry;
  });
  const server = await createTestApp({ features: { anilist, probe } });
  if (!registry) throw new Error('the probe did not run');
  return { ...server, registry };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the AniList feature', () => {
  it('registers AniList without a key, caching its answers in the database', async () => {
    const answer = { data: { Media: { id: 15125, title: { romaji: 'Teekyuu' } } } };
    const fetch = vi.fn(() => Promise.resolve(Response.json(answer)));
    vi.stubGlobal('fetch', fetch);
    const { registry, database } = await start();
    const provider = registry.metadata.get('anilist') as MetadataProvider;
    const ref = { mediaType: 'anime', source: 'anilist', id: '15125' } as const;
    await expect(provider.get(ref)).resolves.toMatchObject({ title: 'Teekyuu' });
    await provider.get(ref);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(database.cache.get('anilist', 'details?id=15125')).toEqual(answer.data);
  });

  it("serves AniList's covers and banners through the image route", async () => {
    const { database } = await start();
    const cdn = 'https://s4.anilist.co/file/anilistcdn/media/anime';
    for (const address of [
      `${cdn}/cover/large/bx154587-qQTzQnEJJ3oB.jpg`,
      `${cdn}/cover/medium/bx154587-qQTzQnEJJ3oB.jpg`,
      `${cdn}/banner/154587-ivXNJ23SM1xB.jpg`,
    ]) {
      expect(imagePath(database, address)).toMatch(/^\/api\/images\//);
    }
    for (const address of [
      `${cdn}/../user/avatar/large/1.png`,
      'https://s4.anilist.co/file/anilistcdn/user/avatar/large/b1-x.png',
      'https://anilist.co/file/anilistcdn/media/anime/banner/1-x.jpg',
    ]) {
      expect(imagePath(database, address)).toBeUndefined();
    }
  });
});
