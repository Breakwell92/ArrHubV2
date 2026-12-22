import type { MetadataDescriber, MetadataTitle, TitleRequest } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { FeatureContext } from '../../app/feature.js';
import { createTestApp } from '../../testing/app.js';
import discoverDetails from '../discover-details/index.js';
import library from '../library/index.js';
import requests from './index.js';

const film = (number: number): MetadataTitle => ({
  mediaType: 'film',
  title: `Made-up film ${String(number)}`,
  year: 2021,
  externalIds: { tmdb: String(number) },
  alternativeTitles: [],
});
const films = Array.from({ length: 30 }, (_, index) => film(index + 1));

class Describer extends FakeMetadataProvider implements MetadataDescriber {
  constructor() {
    super({ id: 'tmdb', entries: films.map((title) => ({ title })) });
  }
  details({ id }: { id: string }) {
    const title = films.find(({ externalIds }) => externalIds.tmdb === id);
    return Promise.resolve(
      title && { title, genres: [], cast: [], characters: [], recommendations: [] },
    );
  }
  person() {
    return Promise.resolve(undefined);
  }
}

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const start = async () => {
  let context: FeatureContext | undefined;
  const server = await createTestApp({
    features: {
      'discover-details': discoverDetails,
      library,
      requests,
      'metadata-tmdb': (feature) => {
        context = feature;
        feature.registry.metadata.register(new Describer());
      },
    },
  });
  closers.push(() => server.app.close());
  const member = () => server.pairDevice(undefined, { role: 'member', canDownload: true }).headers;
  const send = async (
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    headers: Record<string, string>,
    payload?: object,
  ) => {
    const { statusCode, body } = await server.app.inject({
      method,
      url: `/api/requests${path}`,
      headers,
      ...(payload && { payload }),
    });
    return { status: statusCode, body: (body ? JSON.parse(body) : undefined) as unknown };
  };
  const ask = async (headers: Record<string, string>, id: number) => {
    const answer = await send('POST', '', headers, {
      provider: 'tmdb',
      mediaType: 'film',
      id: String(id),
    });
    return { ...answer, body: answer.body as TitleRequest };
  };
  const list = async (headers: Record<string, string>) =>
    ((await send('GET', '', headers)).body as { items: TitleRequest[] }).items;
  const internal = () => ({
    authorization: `Bearer ${context?.auth.createInternalToken() ?? ''}`,
  });
  return { ...server, admin: server.pairDevice().headers, member, send, ask, list, internal };
};

describe('/api/requests', () => {
  it('lets a member ask once for a title, by the name the server looks up', async () => {
    const { member, ask, list, admin, send } = await start();
    const sam = member();
    const first = await ask(sam, 1);
    expect(first).toMatchObject({
      status: 201,
      body: { title: 'Made-up film 1', status: 'waiting' },
    });
    expect((await ask(sam, 1)).body.id).toBe(first.body.id);
    expect((await ask(sam, 999)).status).toBe(404);
    const spoofed = { provider: 'tmdb', mediaType: 'film', id: '2', title: 'Something else' };
    expect((await send('POST', '', sam, spoofed)).status).toBe(400);
    expect(await list(admin)).toHaveLength(1);
  });

  it('keeps members to their own requests, and from answering any', async () => {
    const { member, ask, list, send } = await start();
    const [sam, alex] = [member(), member()];
    const { id } = (await ask(sam, 1)).body;
    expect(await list(alex)).toEqual([]);
    expect((await send('DELETE', `/${id}`, alex)).status).toBe(404);
    expect((await send('POST', `/${id}/approve`, sam)).status).toBe(403);
    expect((await send('POST', `/${id}/decline`, sam)).status).toBe(403);
    expect((await send('DELETE', `/${id}`, sam)).status).toBe(204);
    expect(await list(sam)).toEqual([]);
  });

  it('adds an approved title once, and answers everyone who asked', async () => {
    const { member, admin, ask, list, send, database } = await start();
    const [sam, alex] = [member(), member()];
    const { id } = (await ask(sam, 1)).body;
    await ask(alex, 1);
    const approved = await send('POST', `/${id}/approve`, admin);
    expect(approved).toMatchObject({ status: 200, body: { status: 'approved' } });
    const [title, ...others] = database.titles.list();
    expect(title).toMatchObject({ title: 'Made-up film 1', monitored: true });
    expect(others).toEqual([]);
    expect(await list(alex)).toMatchObject([{ status: 'approved', titleId: title?.id }]);
    expect((await send('POST', `/${id}/decline`, admin)).status).toBe(409);
    expect((await ask(sam, 1)).status).toBe(409);
  });

  it('stops one person from asking without end', async () => {
    const { member, ask } = await start();
    const sam = member();
    for (let id = 1; id <= 25; id += 1) expect((await ask(sam, id)).status).toBe(201);
    expect((await ask(sam, 26)).status).toBe(429);
    expect((await ask(member(), 26)).status).toBe(201);
  });

  it('never answers a model', async () => {
    const { internal, send, ask } = await start();
    expect((await send('GET', '', internal())).status).toBe(403);
    expect((await ask(internal(), 1)).status).toBe(403);
  });
});
