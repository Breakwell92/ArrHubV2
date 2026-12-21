import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ArrRequestError, createArrClient } from './client.js';
import { type FakeArr, startFakeArr } from './testing/index.js';

const fakes: FakeArr[] = [];
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.close();
});
const start = async () => {
  const fake = await startFakeArr('radarr');
  fakes.push(fake);
  return fake;
};

describe('createArrClient', () => {
  it('has nothing but get', () => {
    const client = createArrClient({ baseUrl: 'http://127.0.0.1:1', apiKey: 'key' });
    expect(Object.keys(client)).toEqual(['get']);
    expect(Object.isFrozen(client)).toBe(true);
  });

  it('sends GET with the key in X-Api-Key, and nowhere else', async () => {
    const sent: { url: string; init: RequestInit | undefined }[] = [];
    const client = createArrClient(
      { baseUrl: 'http://arr.test/radarr/', apiKey: 'secret-key' },
      {
        fetch: (input, init) => {
          sent.push({ url: (input as URL).href, init });
          return Promise.resolve(Response.json({ ok: true }));
        },
      },
    );
    await client.get('api/v3/movie', { seriesId: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('http://arr.test/radarr/api/v3/movie?seriesId=1');
    expect(sent[0]?.init).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { 'X-Api-Key': 'secret-key' },
    });
    expect(sent[0]?.init?.body).toBeUndefined();
  });

  it('reads a real server on loopback', async () => {
    const fake = await start();
    const client = createArrClient(fake.connection);
    await expect(client.get('api/v3/system/status')).resolves.toMatchObject({ appName: 'Radarr' });
    expect(fake.requests).toEqual([{ method: 'GET', url: '/api/v3/system/status' }]);
  });

  it('says when the key is refused, without the key', async () => {
    const fake = await start();
    const client = createArrClient({ ...fake.connection, apiKey: 'wrong-key-123' });
    const error = await client.get('api/v3/movie').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ArrRequestError);
    expect(error).toMatchObject({ status: 401, message: 'The API key was refused' });
    expect(JSON.stringify(error) + String(error)).not.toContain('wrong-key-123');
  });

  it('refuses addresses it should not use', () => {
    for (const baseUrl of [
      'ftp://host',
      'not a url',
      'http://user:pass@host',
      'http://host/?a=1',
    ]) {
      expect(() => createArrClient({ baseUrl, apiKey: 'key' })).toThrow(ArrRequestError);
    }
  });

  it('says when it cannot reach the app', async () => {
    const fake = await start();
    await fake.close();
    const client = createArrClient(fake.connection, { timeoutMs: 2000 });
    await expect(client.get('api/v3/movie')).rejects.toThrow(/Could not reach 127\.0\.0\.1/);
  });
});

describe('the package', () => {
  it('sends requests only from the client, and only GET', () => {
    const folder = import.meta.dirname;
    const shipped = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.includes('testing'),
    );
    const callers = shipped.filter((name) =>
      /\bfetch\s*\(|node:http|undici|XMLHttpRequest/.test(readFileSync(join(folder, name), 'utf8')),
    );
    expect(callers).toEqual(['client.ts']);
    const client = readFileSync(join(folder, 'client.ts'), 'utf8');
    expect([...client.matchAll(/method:\s*'(\w+)'/g)].map(([, method]) => method)).toEqual(['GET']);
  });
});
