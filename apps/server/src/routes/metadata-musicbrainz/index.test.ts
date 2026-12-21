import type { MetadataProvider } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { Config } from '../../config/config.js';
import type { Registry } from '../../registry/registry.js';
import { createTestApp } from '../../testing/app.js';
import musicbrainz from './index.js';

const okComputer = 'b1392450-e666-3926-a536-22c65f834433';
const ref = { mediaType: 'music', source: 'musicbrainz', id: okComputer } as const;
const answer = { id: okComputer, title: 'OK Computer', 'first-release-date': '1997-05-21' };

const start = async (config: Partial<Config> = {}) => {
  let registry: Registry | undefined;
  const probe = defineFeature((context) => {
    registry = context.registry;
  });
  const server = await createTestApp({ config, features: { musicbrainz, probe } });
  if (!registry) throw new Error('the probe did not run');
  return { ...server, registry };
};

/** MusicBrainz answers with the album, and the Cover Art Archive with no cover. */
const stubFetch = () => {
  const fetch = vi.fn((url: string) =>
    Promise.resolve(
      url.startsWith('https://musicbrainz.org/')
        ? Response.json(answer)
        : new Response('Not Found', { status: 404 }),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the MusicBrainz feature', () => {
  it('registers MusicBrainz without a key, caching its answers in the database', async () => {
    const fetch = stubFetch();
    const { registry, database } = await start();
    const provider = registry.metadata.get('musicbrainz') as MetadataProvider;
    await expect(provider.get(ref)).resolves.toMatchObject({ title: 'OK Computer', year: 1997 });
    await provider.get(ref);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      database.cache.get('musicbrainz', `release-group/${okComputer}?inc=artist-credits`),
    ).toEqual(answer);
    expect(database.cache.get('musicbrainz', `caa:release-group/${okComputer}`)).toEqual({
      images: [],
    });
  });

  it('names the configured contact in its User-Agent', async () => {
    const fetch = stubFetch();
    const { registry } = await start({ musicbrainzContact: 'https://example.org/contact' });
    const provider = registry.metadata.get('musicbrainz') as MetadataProvider;
    await provider.get(ref);
    const init = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init[1].headers).get('user-agent')).toBe(
      'ArrHub/2.0 ( https://example.org/contact )',
    );
  });
});
