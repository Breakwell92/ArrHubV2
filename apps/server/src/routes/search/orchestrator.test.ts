// The AI pick as the server wires it: inside the language gate, with the AI client of the moment.
// The model is a fake on loopback; nothing here reaches a real service.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpAiClient } from '@arrhub/ai';
import type { Search } from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexerId, result, startSearchServer } from './testing.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// The search runs in the background and asks the model over HTTP, which is slow on a busy machine.
const waitLonger = { timeout: 8_000 };

const aiReason = '1080p WEB, 7 GB, 300 seeders; the BluRay is bigger for little gain';
const comparison = 'The 1080p WEB is far over the size limit; the 720p WEB fits but looks worse';

/** An OpenAI-compatible model that answers the pick, the comparison and the language judge. */
const modelServer = async () => {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      bodies.push(raw);
      const answer = raw.includes('You choose which video release')
        ? { choice: 2, reason: aiReason }
        : raw.includes('Two video releases')
          ? { comparison }
          : { audio: ['en'], subtitles: [], confidence: 0.9, reason: 'English' };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: JSON.stringify(answer) },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, bodies };
};

// Stands for TMDB data: the title's name, original title and overview. The film is found by its
// alternative title, which the release names hold.
const tmdb = {
  title: 'Zorblax Tmdb Title',
  originalTitle: 'Quuxle Original',
  overview: 'Wexford overview text',
};

const start = async () => {
  const server = await startSearchServer();
  cleanups.push(() => server.app.close());
  const model = await modelServer();
  server.registry.ai = new HttpAiClient({
    local: { protocol: 'openai', baseUrl: model.url, model: 'fake-model' },
    fallback: 'none',
    timeoutSeconds: 5,
  });
  const title = server.database.titles.create({
    mediaType: 'film',
    ...tmdb,
    year: 1995,
    runtimeMinutes: 170,
    alternativeTitles: ['Heat'],
    externalIds: { tmdb: '1949' },
    monitored: true,
    waitForMatch: false,
  });
  /** No request to the model held any TMDB data. */
  const noTmdb = () => {
    expect(model.bodies.length).toBeGreaterThan(0);
    for (const body of model.bodies) {
      expect(body).not.toMatch(/Zorblax|Quuxle|Wexford/);
    }
  };
  return { ...server, model, title, noTmdb };
};

describe('the AI pick in a search', { timeout: 15_000 }, () => {
  it('grabs what the model picks, and stores its reason with the grab', async () => {
    const { send, database, title, adds, noTmdb, model } = await start();
    await send('POST', '/api/searches/automatic', { titleId: title.id });
    await vi.waitFor(() => {
      expect(database.grabs.list({ titleId: title.id })).toHaveLength(1);
    }, waitLonger);
    const [grab] = database.grabs.list({ titleId: title.id });
    const pick = database.picks.get(grab?.releasePickId ?? ('' as never));
    expect(pick).toMatchObject({ pickedBy: 'ai' });
    // The language gate may add what it knows of the language.
    expect(pick?.reason.startsWith(aiReason)).toBe(true);
    const release = database.releases.get(grab?.releaseId ?? ('' as never));
    expect(release?.releaseName).toBe('Heat.1995.1080p.WEB-DL.DDP5.1.H.264-GRP');
    expect(adds()).toHaveLength(1);
    expect(model.bodies.some((body) => body.includes('You choose which video release'))).toBe(true);
    noTmdb();
  });

  it("shows the model's pick and reason in an interactive search", async () => {
    const { send, finished, title, noTmdb } = await start();
    const started = await send('POST', '/api/searches', { titleId: title.id });
    const search = await finished((started.body as Search).id);
    const names = new Map(search.releases.map((r) => [r.id, r.releaseName]));
    expect(search.pick).toMatchObject({ pickedBy: 'ai', reason: aiReason });
    expect(names.get(search.pick?.releaseId ?? ('' as never))).toBe(
      'Heat.1995.1080p.WEB-DL.DDP5.1.H.264-GRP',
    );
    noTmdb();
  });

  it('compares the two nearest offers when nothing meets the requirements', async () => {
    const { send, database, registry, title, adds, noTmdb } = await start();
    registry.indexers.remove(indexerId);
    registry.indexers.register(
      new FakeIndexerProvider({
        indexerId,
        capabilities: {
          categories: [{ id: 2000, name: 'Movies', mediaTypes: ['film'], platforms: [] }],
          filmIds: [],
          episodeIds: [],
        },
        results: [
          result('Heat.1995.1080p.WEB-DL.DDP5.1.H.264-GRP', 400),
          result('Heat.1995.720p.WEB-DL.DDP5.1.H.264-GRP', 3),
        ],
      }),
    );
    await send('POST', '/api/searches/automatic', { titleId: title.id });
    await vi.waitFor(() => {
      expect(database.attention.listOpen(title.id)).toHaveLength(1);
    }, waitLonger);
    const [item] = database.attention.listOpen(title.id);
    expect(item).toMatchObject({ kind: 'nothing_meets_requirements' });
    expect(item?.offers).toHaveLength(2);
    expect(item?.message).toMatch(new RegExp(`The nearest are offered\\. ${comparison}$`));
    expect(adds()).toEqual([]);
    noTmdb();
  });
});
