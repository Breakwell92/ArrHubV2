import type { Problem, QualityProfile } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import quality from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const start = async () => {
  const server = await createTestApp({ features: { quality } });
  cleanups.push(() => server.app.close());
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body ? response.json<unknown>() : undefined,
    };
  };
  return { ...server, send };
};

const errorsOf = ({ body }: { body: unknown }) =>
  (body as Problem).errors?.map(({ path, message }) => `${path}: ${message}`);

const input = {
  name: 'Mine',
  allowedQualities: ['HDTV-1080p', 'WEBDL-1080p', 'Bluray-1080p'],
  sizeLimits: [
    { quality: 'WEBDL-1080p', minMbPerMinute: 5, preferredMbPerMinute: 40, maxMbPerMinute: 80 },
  ],
  upgradeUntilQuality: 'Bluray-1080p',
  allowUpgrades: true,
};

describe('quality profiles', () => {
  it('lists profiles by name', async () => {
    const { send } = await start();
    const page = await send('GET', '/api/quality/profiles?pageSize=2&sort=-name');
    expect(page).toEqual({
      status: 200,
      body: {
        items: [
          expect.objectContaining({ name: 'Series Ultra-HD' }),
          expect.objectContaining({ name: 'Series SD' }),
        ],
        total: 21,
      },
    });
  });

  it('creates, changes and deletes a profile', async () => {
    const { send } = await start();
    const created = await send('POST', '/api/quality/profiles', input);
    expect(created.status).toBe(201);
    const profile = created.body as QualityProfile;
    expect(profile).toMatchObject(input);

    const changed = await send('PATCH', `/api/quality/profiles/${profile.id}`, {
      upgradeUntilQuality: null,
      allowUpgrades: false,
      sizeLimits: [{ quality: 'Bluray-1080p', minMbPerMinute: 10 }],
    });
    expect(changed.status).toBe(200);
    expect(changed.body).not.toHaveProperty('upgradeUntilQuality');
    expect(changed.body).toMatchObject({
      name: 'Mine',
      allowUpgrades: false,
      sizeLimits: [{ quality: 'Bluray-1080p', minMbPerMinute: 10 }],
    });

    expect((await send('DELETE', `/api/quality/profiles/${profile.id}`)).status).toBe(204);
    expect((await send('DELETE', `/api/quality/profiles/${profile.id}`)).status).toBe(404);
    expect((await send('PATCH', `/api/quality/profiles/${profile.id}`, { name: 'x' })).status).toBe(
      404,
    );
  });

  it('refuses a profile that breaks the rules between its fields', async () => {
    const { send } = await start();
    const created = await send('POST', '/api/quality/profiles', {
      ...input,
      allowedQualities: ['HDTV-1080p', 'Nonsense-9000p'],
    });
    expect(created).toMatchObject({
      status: 400,
      body: { type: 'urn:arrhub:problem:validation-failed' },
    });
    expect(errorsOf(created)).toEqual([
      'body.allowedQualities.1: unknown quality',
      'body.upgradeUntilQuality: upgradeUntilQuality must be in allowedQualities',
      'body.sizeLimits.0.quality: size limit quality must be in allowedQualities',
    ]);

    const profile = (await send('POST', '/api/quality/profiles', input)).body as QualityProfile;
    const narrowed = await send('PATCH', `/api/quality/profiles/${profile.id}`, {
      allowedQualities: ['HDTV-1080p', 'WEBDL-1080p'],
    });
    expect(narrowed.status).toBe(400);
    expect(errorsOf(narrowed)).toEqual([
      'body.upgradeUntilQuality: upgradeUntilQuality must be in allowedQualities',
    ]);
  });

  it('keeps a profile that a title uses', async () => {
    const { database, send } = await start();
    const [profile] = database.qualityProfiles.list();
    if (!profile) throw new Error('no profile');
    database.titles.create({
      mediaType: 'film',
      title: 'Heat',
      year: 1995,
      externalIds: { tmdb: '949' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      qualityProfileId: profile.id,
    });
    expect(await send('DELETE', `/api/quality/profiles/${profile.id}`)).toMatchObject({
      status: 409,
      body: { type: 'urn:arrhub:problem:profile-in-use' },
    });
  });
});

describe('GET /api/quality/qualities', () => {
  it('lists every quality, best first when asked', async () => {
    const { send } = await start();
    const { status, body } = await send('GET', '/api/quality/qualities?sort=-order&pageSize=3');
    expect(status).toBe(200);
    const page = body as { items: { name: string }[]; total: number };
    expect(page.total).toBeGreaterThan(20);
    // Music's qualities are ordered after video's.
    expect(page.items.map(({ name }) => name)).toEqual(['FLAC 24bit', 'ALAC 24bit', 'DSD']);
  });
});
