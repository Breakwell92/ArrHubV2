import type { MetadataProvider } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { Registry } from '../../registry/registry.js';
import type { Config } from '../../config/config.js';
import { createTestApp } from '../../testing/app.js';
import { sendJson, startFakeHttp } from '../../testing/fake-http.js';
import { imagePath } from '../images/image-address.js';
import tmdb from './index.js';

const key = 'tmdb-test-token-0123456789';

const start = async (secrets: Record<string, string>, config: Partial<Config> = {}) => {
  let registry: Registry | undefined;
  const probe = defineFeature((context) => {
    registry = context.registry;
  });
  const server = await createTestApp({ config: { secrets, ...config }, features: { tmdb, probe } });
  if (!registry) throw new Error('the probe did not run');
  return { ...server, registry };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the TMDB feature', () => {
  it('stays off without a key', async () => {
    const { registry, lines } = await start({});
    expect(registry.metadata.get('tmdb')).toBeUndefined();
    expect(lines.join('')).toContain('there is no TMDB key');
  });

  it('registers TMDB, caching its answers in the database without the key', async () => {
    const fetch = vi.fn(() => Promise.resolve(Response.json({ id: 11, title: 'Star Wars' })));
    vi.stubGlobal('fetch', fetch);
    const { registry, database, lines } = await start({ tmdb: key });
    const provider = registry.metadata.get('tmdb') as MetadataProvider;
    const ref = { mediaType: 'film', source: 'tmdb', id: '11' } as const;
    await expect(provider.get(ref)).resolves.toMatchObject({ title: 'Star Wars' });
    await provider.get(ref);
    expect(fetch).toHaveBeenCalledTimes(1);
    const cacheKey = '/movie/11?append_to_response=alternative_titles&language=en-US';
    expect(database.cache.get('tmdb', cacheKey)).toEqual({ id: 11, title: 'Star Wars' });
    expect(lines.join('')).not.toContain(key);
  });

  it('uses the configured API and image addresses', async () => {
    const fake = await startFakeHttp((_request, response) => {
      sendJson(response, { id: 11, title: 'Star Wars', poster_path: '/poster.jpg' });
    });
    try {
      const config = { tmdbUrl: `${fake.url}/3`, tmdbImageUrl: `${fake.url}/t/p` };
      const { registry, database } = await start({ tmdb: key }, config);
      const provider = registry.metadata.get('tmdb') as MetadataProvider;
      const title = await provider.get({ mediaType: 'film', source: 'tmdb', id: '11' });
      expect(fake.requests[0]?.url).toBe(
        '/3/movie/11?append_to_response=alternative_titles&language=en-US',
      );
      expect(fake.requests[0]?.headers.authorization).toBe(`Bearer ${key}`);
      expect(title?.posterUrl).toBe(`${fake.url}/t/p/w500/poster.jpg`);
      expect(imagePath({ database, config }, title?.posterUrl)).toMatch(/^\/api\/images\//);
    } finally {
      await fake.close();
    }
  });
});
