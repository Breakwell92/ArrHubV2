import type { IndexerEntry, Problem } from '@arrhub/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Registry } from '../../registry/registry.js';
import type { Config } from '../../config/config.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import indexers from './index.js';

const apiKey = 'sekrit-key-4242';

const caps = `<caps>
  <searching><search available="yes" supportedParams="q" /></searching>
  <categories><category id="2000" name="Movies" /></categories>
</caps>`;

const feed = `<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel>
  <item>
    <title>Heat.1995.1080p.BluRay.x264-GROUP</title>
    <guid>https://site.example/details/1</guid>
    <link>https://site.example/download/1?apikey=${apiKey}</link>
    <size>1000000</size>
    <category>2000</category>
    <torznab:attr name="seeders" value="5" />
  </item>
</channel></rss>`;

/** Answers fetch in this process, as a Torznab site that wants `apiKey`. Nothing leaves it. */
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn((input: URL | string) => {
    const url = new URL(input);
    if (url.searchParams.get('apikey') !== apiKey) {
      return Promise.resolve(new Response('<error code="100" description="Invalid API Key" />'));
    }
    return Promise.resolve(new Response(url.searchParams.get('t') === 'caps' ? caps : feed));
  });
  vi.stubGlobal('fetch', fetchMock);
});

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllGlobals();
});

const start = async (config: Partial<Config> = {}) => {
  let registry: Registry | undefined;
  const capture = defineFeature((context) => {
    registry = context.registry;
  });
  const server = await createTestApp({ config, features: { indexers, capture } });
  cleanups.push(() => server.app.close());
  if (!registry) throw new Error('no registry');
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      text: response.body,
      body: response.body ? response.json<unknown>() : undefined,
    };
  };
  return { ...server, registry, send };
};

const errorsOf = ({ body }: { body: unknown }) =>
  (body as Problem).errors?.map(({ path, message }) => `${path}: ${message}`);

const torznab = {
  name: 'My Torznab',
  kind: 'torznab',
  baseUrl: 'https://site.example/',
  apiKey,
  enabled: true,
  priority: 10,
  minSeeders: 1,
  useFlareSolverr: false,
};

describe('indexers', () => {
  it('starts with the default public indexers enabled, without asking any of them', async () => {
    const { send, registry } = await start();
    const page = await send('GET', '/api/indexers?sort=name');
    const items = (page.body as { items: IndexerEntry[] }).items;
    expect(items.map(({ name, definitionId, enabled }) => [name, definitionId, enabled])).toEqual([
      ['Knaben', 'knaben', true],
      ['nekoBT', 'nekobt', true],
      ['Nyaa.si', 'nyaasi', true],
      ['RuTor', 'rutor', true],
      ['The Pirate Bay', 'thepiratebay', true],
      ['YTS', 'yts', true],
    ]);
    expect(items[0]?.health).toEqual({ status: 'unknown', consecutiveFailures: 0 });
    expect(registry.indexers.list()).toHaveLength(6);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts with no indexers when the defaults are turned off', async () => {
    const { send, registry, database } = await start({ defaultIndexers: false });
    const page = await send('GET', '/api/indexers');
    expect((page.body as { items: IndexerEntry[] }).items).toEqual([]);
    expect(registry.indexers.list()).toEqual([]);
    // Turning them on later still adds them to an install that has none.
    expect(database.settings.get('indexers.defaultsAdded', z.boolean())).toBeUndefined();
  });

  it('lists the bundled definitions', async () => {
    const { send } = await start();
    const page = await send('GET', '/api/indexers/definitions?pageSize=2');
    expect(page.body).toEqual({
      items: [
        { id: 'bangumi-moe', name: 'Bangumi Moe', baseUrl: 'https://bangumi.moe/' },
        { id: 'internetarchive', name: 'Internet Archive', baseUrl: 'https://archive.org/' },
      ],
      total: 8,
    });
  });

  it('adds, changes, disables and deletes an indexer without ever sending its key back', async () => {
    const { send, registry, lines } = await start();
    const created = await send('POST', '/api/indexers', torznab);
    expect(created.status).toBe(201);
    const indexer = created.body as IndexerEntry;
    expect(indexer).toMatchObject({ name: 'My Torznab', hasApiKey: true, priority: 10 });
    expect(registry.indexers.get(indexer.id)).toBeDefined();

    const url = `/api/indexers/${indexer.id}`;
    const moved = await send('PATCH', url, { baseUrl: 'https://other.example/' });
    expect(errorsOf(moved)).toEqual(['body.apiKey: give the API key again for a new host']);
    const same = await send('PATCH', url, {
      baseUrl: 'https://site.example/torznab/',
      priority: 2,
    });
    expect(same.body).toMatchObject({ baseUrl: 'https://site.example/torznab/', hasApiKey: true });

    const disabled = await send('PATCH', url, { enabled: false });
    expect(disabled.body).toMatchObject({ enabled: false });
    expect(registry.indexers.get(indexer.id)).toBeUndefined();

    const cleared = await send('PATCH', url, { apiKey: null, enabled: true });
    expect(cleared.body).toMatchObject({ hasApiKey: false, enabled: true });
    expect(registry.indexers.get(indexer.id)).toBeDefined();

    expect((await send('DELETE', url)).status).toBe(204);
    expect((await send('DELETE', url)).status).toBe(404);
    expect((await send('PATCH', url, { priority: 3 })).status).toBe(404);
    expect(registry.indexers.get(indexer.id)).toBeUndefined();

    const answers = [created, same, disabled, cleared].map(({ text }) => text).join('');
    expect(answers).not.toContain(apiKey);
    expect(lines.join('')).not.toContain(apiKey);
  });

  it('refuses settings that cannot work', async () => {
    const { send } = await start();
    const definition = { ...torznab, kind: 'definition', definitionId: 'nowhere' };
    expect(errorsOf(await send('POST', '/api/indexers', definition))).toEqual([
      'body.definitionId: there is no such bundled definition',
      'body.apiKey: bundled definitions take no API key',
    ]);
    const withKeyInAddress = { ...torznab, baseUrl: `https://site.example/?apikey=${apiKey}` };
    const refused = await send('POST', '/api/indexers', withKeyInAddress);
    expect(errorsOf(refused)).toEqual([
      'body.baseUrl: the address must not hold a login, query or fragment: put a key in apiKey',
    ]);
    expect(refused.text).not.toContain(apiKey);
    const stray = await send('POST', '/api/indexers', { ...torznab, definitionId: 'nyaasi' });
    expect(errorsOf(stray)).toEqual(['body.definitionId: only definition indexers have one']);
    const [nyaa] = ((await send('GET', '/api/indexers')).body as { items: IndexerEntry[] }).items;
    const badName = await send('PATCH', `/api/indexers/${nyaa?.id ?? ''}`, { name: '' });
    expect(badName.status).toBe(400);
  });

  it('tests settings before they are saved', async () => {
    const { send, lines } = await start();
    expect((await send('POST', '/api/indexers/test', torznab)).body).toEqual({
      ok: true,
      message: 'The indexer answered',
    });
    const wrong = await send('POST', '/api/indexers/test', { ...torznab, apiKey: 'wrong-key-99' });
    expect(wrong.body).toMatchObject({ ok: false });
    expect(wrong.text).not.toContain('wrong-key-99');
    expect(lines.join('')).not.toContain(apiKey);
  });

  it('tests a saved indexer, and keeps its health when nothing changes', async () => {
    const { send } = await start();
    const { id } = (await send('POST', '/api/indexers', torznab)).body as IndexerEntry;
    const url = `/api/indexers/${id}`;

    // With a changed key, it tests without saving the key or the health.
    const changed = await send('POST', `${url}/test`, { apiKey: 'wrong-key-99' });
    expect(changed.body).toMatchObject({ ok: false });
    const listed = async () =>
      ((await send('GET', '/api/indexers')).body as { items: IndexerEntry[] }).items.find(
        (item) => item.id === id,
      );
    expect((await listed())?.health.status).toBe('unknown');

    expect((await send('POST', `${url}/test`, {})).body).toMatchObject({ ok: true });
    const health = (await listed())?.health;
    expect(health).toMatchObject({ status: 'healthy', consecutiveFailures: 0 });
    expect(health?.responseMs).toBeGreaterThanOrEqual(0);

    const moved = await send('POST', `${url}/test`, { baseUrl: 'https://other.example/' });
    expect(moved.status).toBe(400);
    expect(
      (await send('POST', '/api/indexers/00000000-0000-4000-8000-000000000009/test', {})).status,
    ).toBe(404);
  });

  it('uses the FlareSolverr address from the settings, read when it searches', async () => {
    const { send, database } = await start();
    const solverFetch = vi.fn((input: URL | string) =>
      Promise.resolve(
        new URL(input).host === 'solver.test:8191'
          ? Response.json({ status: 'ok', solution: { status: 200, response: '<html></html>' } })
          : new Response('', { status: 403, headers: { 'cf-mitigated': 'challenge' } }),
      ),
    );
    vi.stubGlobal('fetch', solverFetch);
    const { id } = (
      await send('POST', '/api/indexers', {
        ...torznab,
        apiKey: undefined,
        name: 'Rutor behind Cloudflare',
        kind: 'definition',
        definitionId: 'rutor',
        baseUrl: 'https://rutor.test/',
        useFlareSolverr: true,
      })
    ).body as IndexerEntry;
    const test = async () => (await send('POST', `/api/indexers/${id}/test`, {})).body;
    expect(await test()).toMatchObject({
      ok: false,
      message: 'Cloudflare blocked the request. Set the FlareSolverr address in Settings',
    });

    database.settings.set('general', { flareSolverrUrl: 'http://solver.test:8191/' });
    // FlareSolverr got the page, which has no results in it.
    expect(await test()).toMatchObject({
      ok: false,
      message: 'the indexer answered, but no results could be read',
    });
    const hosts = solverFetch.mock.calls.map(([input]) => new URL(input).host);
    expect(hosts).toContain('solver.test:8191');
  });

  it('records failures from searches through the registry', async () => {
    const { send, registry } = await start();
    const created = (await send('POST', '/api/indexers', torznab)).body as IndexerEntry;
    await send('PATCH', `/api/indexers/${created.id}`, {
      apiKey: 'wrong-key-99',
    });
    const provider = registry.indexers.get(created.id);
    await expect(
      provider?.search({ mediaType: 'film', kind: 'text', text: 'Heat' }),
    ).rejects.toThrow();
    const { items } = (await send('GET', '/api/indexers')).body as { items: IndexerEntry[] };
    expect(items.find((item) => item.id === created.id)?.health).toMatchObject({
      status: 'failing',
      consecutiveFailures: 1,
    });
  });
});
