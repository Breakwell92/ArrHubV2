import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mappingFixture } from '../testing/mapping.js';
import { MappingListError } from './anime-lists.js';
import { AnimeMappingStore, animeListsUrl, fribbListUrl, mappingFileName } from './store.js';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), 'anime-mapping-'));
  folders.push(made);
  return join(made, 'cache');
};

const xml = mappingFixture('anime-list.xml');
const json = mappingFixture('anime-list-mini.json');
const now = () => new Date('2026-12-21T09:00:00.000Z');

/** Serves the fixture lists at the real addresses, or what `answers` says for one of them. */
const serve = (answers: Partial<Record<string, () => Response | Promise<Response>>> = {}) =>
  vi.fn<typeof fetch>(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const answer = answers[url];
    if (answer) return answer();
    if (url === animeListsUrl) return new Response(xml);
    if (url === fribbListUrl) return new Response(json);
    return new Response('not found', { status: 404 });
  });

describe('AnimeMappingStore', () => {
  it('has no mapping until there is one, and loads nothing from an empty folder', () => {
    const store = new AnimeMappingStore({ directory: folder(), fetch: serve() });
    expect(store.current()).toBeUndefined();
    expect(store.load()).toBe(false);
    expect(store.current()).toBeUndefined();
  });

  it('downloads both lists without following redirects, and keeps the joined mapping', async () => {
    const directory = folder();
    const fetch = serve();
    const store = new AnimeMappingStore({ directory, fetch, now });
    const mapping = await store.refresh();
    expect(mapping.size).toBe(28);
    expect(store.current()).toBe(mapping);
    expect(store.fetchedAt).toEqual(now());
    expect(fetch.mock.calls.map(([url, init]) => [url, init?.redirect])).toEqual([
      [animeListsUrl, 'error'],
      [fribbListUrl, 'error'],
    ]);
    expect(readdirSync(directory)).toEqual([mappingFileName]);

    // Another start reads it from disk.
    const next = new AnimeMappingStore({ directory, fetch: serve() });
    expect(next.load()).toBe(true);
    expect(next.current()?.forAniList(104578)).toEqual(mapping.forAniList(104578));
    expect(next.fetchedAt).toEqual(now());
  });

  it('keeps the last good copy, in memory and on disk, when a refresh fails', async () => {
    const directory = folder();
    const store = new AnimeMappingStore({ directory, fetch: serve(), now });
    const good = await store.refresh();
    const file = readFileSync(join(directory, mappingFileName), 'utf8');

    const failures: [string, Partial<Record<string, () => Response>>][] = [
      ['HTTP 503', { [fribbListUrl]: () => new Response('down', { status: 503 }) }],
      ['not valid XML', { [animeListsUrl]: () => new Response('<anime-list><anime') }],
      ['not valid JSON', { [fribbListUrl]: () => new Response('{') }],
      ['not an array', { [fribbListUrl]: () => new Response('{}') }],
      ['map no AniList entry', { [fribbListUrl]: () => new Response('[]') }],
    ];
    for (const [message, answers] of failures) {
      const failing = new AnimeMappingStore({ directory, fetch: serve(answers) });
      expect(failing.load()).toBe(true);
      await expect(failing.refresh()).rejects.toThrow(message);
      expect(failing.current()?.size).toBe(good.size);
    }
    const broken = new AnimeMappingStore({
      directory,
      fetch: serve({ [fribbListUrl]: () => new Response('down', { status: 500 }) }),
    });
    broken.load();
    await expect(broken.refresh()).rejects.toThrow(MappingListError);
    expect(readFileSync(join(directory, mappingFileName), 'utf8')).toBe(file);
    expect(readdirSync(directory)).toEqual([mappingFileName]);
  });

  it('refuses a download bigger than the limit, as told or as sent', async () => {
    const told = new AnimeMappingStore({
      directory: folder(),
      maxBytes: 1000,
      fetch: serve({
        [animeListsUrl]: () => new Response(xml, { headers: { 'content-length': '99999' } }),
      }),
    });
    await expect(told.refresh()).rejects.toThrow('the Anime-Lists file is bigger than 1000 bytes');
    const sent = new AnimeMappingStore({ directory: folder(), maxBytes: 1000, fetch: serve() });
    await expect(sent.refresh()).rejects.toThrow('bigger than 1000 bytes');
    expect(sent.current()).toBeUndefined();
  });

  it('gives up on a download that takes too long, or when aborted', async () => {
    const hang = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    const slow = new AnimeMappingStore({ directory: folder(), timeoutMs: 20, fetch: hang });
    await expect(slow.refresh()).rejects.toThrow(/timed? ?out/i);
    const stopping = new AbortController();
    const stopped = new AnimeMappingStore({ directory: folder(), fetch: hang });
    const refresh = stopped.refresh(stopping.signal);
    stopping.abort(new Error('the server is stopping'));
    await expect(refresh).rejects.toThrow('the server is stopping');
  });

  it('refuses a cache file that is not one, keeping the mapping in use', async () => {
    const directory = folder();
    const store = new AnimeMappingStore({ directory, fetch: serve(), now });
    await store.refresh();
    writeFileSync(join(directory, mappingFileName), '{"version": 2}');
    expect(() => store.load()).toThrow('is not a mapping file');
    writeFileSync(join(directory, mappingFileName), 'nope');
    expect(() => store.load()).toThrow('is not valid JSON');
    expect(store.current()?.size).toBe(28);
  });
});
