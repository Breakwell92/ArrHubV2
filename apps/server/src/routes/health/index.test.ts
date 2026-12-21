import { afterEach, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import settingsFeature from '../settings/index.js';
import healthFeature from './index.js';

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

it("lets a page from the server's other address read the health check, and no one else", async () => {
  const { app } = await createTestApp({
    features: { health: healthFeature, settings: settingsFeature },
  });
  closers.push(() => app.close());
  await app.inject({
    method: 'PATCH',
    url: '/api/settings',
    headers: asAdmin,
    payload: {
      addresses: { lan: 'http://192.168.1.10:4848', tailscale: 'https://media.example.ts.net' },
    },
  });
  const ask = (origin: string) => app.inject({ url: '/api/health', headers: { origin } });

  const fromLan = await ask('http://192.168.1.10:4848');
  expect(fromLan.statusCode).toBe(200);
  expect(fromLan.headers['access-control-allow-origin']).toBe('http://192.168.1.10:4848');
  expect(fromLan.headers.vary).toBe('Origin');
  expect((await ask('https://media.example.ts.net')).headers['access-control-allow-origin']).toBe(
    'https://media.example.ts.net',
  );
  const stranger = await ask('https://evil.example');
  expect(stranger.statusCode).toBe(200);
  expect(stranger.headers).not.toHaveProperty('access-control-allow-origin');
});
