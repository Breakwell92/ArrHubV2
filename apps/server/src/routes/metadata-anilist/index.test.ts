import type { MetadataProvider } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { Registry } from '../../registry/registry.js';
import type { Config } from '../../config/config.js';
import { createTestApp } from '../../testing/app.js';
import { sendJson, startFakeHttp } from '../../testing/fake-http.js';
import { imagePath } from '../images/image-address.js';
import anilist from './index.js';

const start = async (config: Partial<Config> = {}) => {
  let registry: Registry | undefined;
  const probe = defineFeature((context) => {
    registry = context.registry;
  });
  const server = await createTestApp({ config, features: { anilist, probe } });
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
      expect(imagePath({ database, config: {} }, address)).toMatch(/^\/api\/images\//);
    }
    for (const address of [
      `${cdn}/../user/avatar/large/1.png`,
      'https://s4.anilist.co/file/anilistcdn/user/avatar/large/b1-x.png',
      'https://anilist.co/file/anilistcdn/media/anime/banner/1-x.jpg',
    ]) {
      expect(imagePath({ database, config: {} }, address)).toBeUndefined();
    }
  });

  it('uses the configured address', async () => {
    const answer = { data: { Media: { id: 15125, title: { romaji: 'Teekyuu' } } } };
    const fake = await startFakeHttp((_request, response) => {
      sendJson(response, answer);
    });
    try {
      const { registry } = await start({ anilistUrl: `${fake.url}/graphql` });
      const provider = registry.metadata.get('anilist') as MetadataProvider;
      const ref = { mediaType: 'anime', source: 'anilist', id: '15125' } as const;
      await expect(provider.get(ref)).resolves.toMatchObject({ title: 'Teekyuu' });
      expect(fake.requests).toHaveLength(1);
      expect(fake.requests[0]).toMatchObject({ method: 'POST', url: '/graphql' });
      expect(JSON.parse(fake.requests[0]?.body ?? '{}')).toMatchObject({
        variables: { id: 15125 },
      });
    } finally {
      await fake.close();
    }
  });
});
