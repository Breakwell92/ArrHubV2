import type { MetadataProvider } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { Registry } from '../../registry/registry.js';
import { createTestApp } from '../../testing/app.js';
import igdb from './index.js';

const clientId = 'igdb-test-client-id-0123';
const clientSecret = 'igdb-test-client-secret-0123';

const start = async (secrets: Record<string, string>) => {
  let registry: Registry | undefined;
  const probe = defineFeature((context) => {
    registry = context.registry;
  });
  const server = await createTestApp({ config: { secrets }, features: { igdb, probe } });
  if (!registry) throw new Error('the probe did not run');
  return { ...server, registry };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the IGDB feature', () => {
  it.each([[{}], [{ igdb_client_id: clientId }], [{ igdb_client_secret: clientSecret }]])(
    'stays off without both the client id and secret',
    async (secrets) => {
      const { registry, lines } = await start(secrets);
      expect(registry.metadata.get('igdb')).toBeUndefined();
      expect(lines.join('')).toContain('there is no IGDB client id and secret');
    },
  );

  it('registers IGDB, caching its answers in the database, and never logging the secret or token', async () => {
    const fetch = vi.fn((url: string | URL) =>
      Promise.resolve(
        String(url).startsWith('https://id.twitch.tv/')
          ? Response.json({ access_token: 'igdb-test-token-0123', expires_in: 5_000_000 })
          : Response.json([{ id: 1942, name: 'The Witcher 3: Wild Hunt' }]),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const { registry, lines } = await start({
      igdb_client_id: clientId,
      igdb_client_secret: clientSecret,
    });
    const provider = registry.metadata.get('igdb') as MetadataProvider;
    const ref = { mediaType: 'game', source: 'igdb', id: '1942' } as const;
    await expect(provider.get(ref)).resolves.toMatchObject({ title: 'The Witcher 3: Wild Hunt' });
    await provider.get(ref);
    // One token, and one game: the second answer came from the database.
    expect(fetch).toHaveBeenCalledTimes(2);
    const text = lines.join('');
    for (const secret of [clientSecret, 'igdb-test-token-0123']) {
      expect(text).not.toContain(secret);
    }
  });
});
