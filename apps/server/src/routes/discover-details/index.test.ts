import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { metadataRoutes, PluginError } from '@arrhub/contracts';
import type {
  MetadataDescriber,
  MetadataDetails,
  MetadataPerson,
  MetadataRef,
  MetadataSource,
  MetadataTitle,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { findTmdbData } from '@arrhub/mcp';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature, FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import library from '../library/index.js';
import discoverDetails from './index.js';

// Made-up titles and people. No real names or images.

const film = (title: string, tmdb: string): MetadataTitle => ({
  mediaType: 'film',
  title,
  year: 2021,
  overview: `${title}, made up for tests.`,
  externalIds: { tmdb },
  alternativeTitles: [],
  posterUrl: `https://image.tmdb.org/t/p/w500/poster${tmdb}.jpg`,
  backdropUrl: `https://image.tmdb.org/t/p/w1280/backdrop${tmdb}.jpg`,
  runtimeMinutes: 118,
});
const lantern = film('The Lantern Keeper', '900001');
const salt = film('Salt and Signal', '900003');
const harbour: MetadataTitle = {
  mediaType: 'series',
  title: 'Harbour Lights',
  externalIds: { tmdb: '900002' },
  alternativeTitles: [],
};
const cloud: MetadataTitle = {
  mediaType: 'anime',
  title: 'The Cloud Traveller',
  externalIds: { anilist: '900010' },
  alternativeTitles: [],
  episodeCount: 12,
  posterUrl: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx900010-made.jpg',
};

const lanternDetails: MetadataDetails = {
  title: lantern,
  genres: ['Drama', 'Mystery'],
  rating: 7.5,
  cast: [
    {
      personId: '910001',
      name: 'Ada Fernwood',
      character: 'Mara Quill',
      photoUrl: 'https://image.tmdb.org/t/p/w185/adaFernwood.jpg',
    },
    // An address the server doesn't fetch is left out.
    { personId: '910002', name: 'Bram Oakley', photoUrl: 'https://example.com/bram.jpg' },
  ],
  characters: [],
  recommendations: [salt, lantern, salt],
};
const ada: MetadataPerson = {
  personId: '910001',
  name: 'Ada Fernwood',
  biography: 'A made-up actor.',
  photoUrl: 'https://image.tmdb.org/t/p/w185/adaFernwood.jpg',
  credits: [
    { title: harbour, role: 'Nell Harper', knownFor: true },
    { title: lantern, role: 'Mara Quill', knownFor: true },
    { title: lantern, role: 'Producer', knownFor: false },
    { title: cloud, knownFor: false },
  ],
};
const cloudDetails: MetadataDetails = {
  title: cloud,
  genres: ['Adventure'],
  cast: [],
  characters: [
    {
      name: 'Sora Hanabi',
      role: 'main',
      photoUrl: 'https://s4.anilist.co/file/anilistcdn/character/large/b920001-made.png',
      voiceActors: [
        {
          personId: '930001',
          name: 'Mio Takarada',
          language: 'japanese',
          photoUrl: 'https://s4.anilist.co/file/anilistcdn/staff/large/n930001-made.png',
        },
      ],
    },
  ],
  recommendations: [],
};

/** A metadata provider that can also describe titles and people, from tables. */
class FakeDescriber extends FakeMetadataProvider implements MetadataDescriber {
  readonly detailCalls: MetadataRef[] = [];
  failure: Error | undefined;

  constructor(
    id: MetadataSource,
    private readonly titles: readonly MetadataDetails[],
    private readonly people: readonly MetadataPerson[],
  ) {
    super({ id, entries: titles.map(({ title }) => ({ title })) });
  }

  details(ref: MetadataRef) {
    this.detailCalls.push(ref);
    if (this.failure) return Promise.reject(this.failure);
    return Promise.resolve(
      this.titles.find(
        ({ title }) =>
          title.mediaType === ref.mediaType && title.externalIds[ref.source] === ref.id,
      ),
    );
  }

  person(personId: string) {
    if (this.failure) return Promise.reject(this.failure);
    return Promise.resolve(this.people.find((person) => person.personId === personId));
  }
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const start = async ({ tmdb = true } = {}) => {
  const tmdbFake = new FakeDescriber('tmdb', [lanternDetails], [ada]);
  const anilistFake = new FakeDescriber(
    'anilist',
    [cloudDetails],
    [{ personId: '930001', name: 'Mio Takarada', credits: [{ title: cloud, knownFor: true }] }],
  );
  let context: FeatureContext | undefined;
  const features: Record<string, Feature> = {
    'discover-details': discoverDetails,
    library,
    'metadata-anilist': (feature) => {
      context = feature;
      feature.registry.metadata.register(anilistFake);
    },
  };
  if (tmdb) {
    features['metadata-tmdb'] = ({ registry }) => {
      registry.metadata.register(tmdbFake);
    };
  }
  const server = await createTestApp({ features });
  cleanups.push(() => server.app.close());
  const get = async (url: string, headers: Record<string, string> = asAdmin) => {
    const response = await server.app.inject({ method: 'GET', url, headers });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const internalToken = () => context?.auth.createInternalToken() ?? '';
  return { ...server, tmdbFake, anilistFake, get, internalToken };
};

const imagePath = expect.stringMatching(/^\/api\/images\/[\w-]+$/) as unknown;

describe('GET /api/discover/details/:provider/:mediaType/:id', () => {
  it('describes a film, with every picture through the image route', async () => {
    const { get } = await start();
    const { status, body } = await get('/api/discover/details/tmdb/film/900001');
    expect(status).toBe(200);
    const details = metadataRoutes.details.responses[200].parse(body);
    expect(details).toEqual({
      provider: 'tmdb',
      item: {
        mediaType: 'film',
        title: 'The Lantern Keeper',
        year: 2021,
        overview: 'The Lantern Keeper, made up for tests.',
        externalIds: { tmdb: '900001' },
        posterUrl: imagePath,
      },
      backdropUrl: imagePath,
      runtimeMinutes: 118,
      genres: ['Drama', 'Mystery'],
      rating: 7.5,
      cast: [
        { personId: '910001', name: 'Ada Fernwood', character: 'Mara Quill', photoUrl: imagePath },
        { personId: '910002', name: 'Bram Oakley' },
      ],
      characters: [],
      // Once each, and never the title itself.
      recommendations: [expect.objectContaining({ title: 'Salt and Signal' }) as unknown],
    });
  });

  it('says when the title is in the library', async () => {
    const { get, app } = await start();
    const added = await app.inject({
      method: 'POST',
      url: '/api/library',
      headers: asAdmin,
      payload: { mediaType: 'film', externalIds: { tmdb: '900001' } },
    });
    expect(added.statusCode).toBe(201);
    const { body } = await get('/api/discover/details/tmdb/film/900001');
    const details = metadataRoutes.details.responses[200].parse(body);
    expect(details.item.library).toEqual({
      titleId: added.json<{ id: string }>().id,
      status: 'wanted',
    });
  });

  it('describes an anime from AniList, with its characters and their voices', async () => {
    const { get } = await start();
    const { status, body } = await get('/api/discover/details/anilist/anime/900010');
    expect(status).toBe(200);
    const details = metadataRoutes.details.responses[200].parse(body);
    expect(details.episodeCount).toBe(12);
    expect(details.characters).toEqual([
      {
        name: 'Sora Hanabi',
        role: 'main',
        photoUrl: imagePath,
        voiceActors: [
          { personId: '930001', name: 'Mio Takarada', language: 'japanese', photoUrl: imagePath },
        ],
      },
    ]);
  });

  it('keeps the answer for a while', async () => {
    const { get, tmdbFake } = await start();
    await get('/api/discover/details/tmdb/film/900001');
    await get('/api/discover/details/tmdb/film/900001');
    expect(tmdbFake.detailCalls).toHaveLength(1);
  });

  it('answers 404 for a title the provider lacks, or a media type it has none of', async () => {
    const { get } = await start();
    expect((await get('/api/discover/details/tmdb/film/42')).status).toBe(404);
    expect((await get('/api/discover/details/tmdb/anime/900001')).status).toBe(404);
    expect((await get('/api/discover/details/anilist/film/900010')).status).toBe(404);
    expect((await get('/api/discover/details/tmdb/film/abc')).status).toBe(400);
  });

  it('answers 503 for films without a TMDB key, while anime still work', async () => {
    const { get } = await start({ tmdb: false });
    const answer = await get('/api/discover/details/tmdb/film/900001');
    expect(answer.status).toBe(503);
    expect(answer.body).toMatchObject({ title: expect.stringContaining('no TMDB key') as unknown });
    expect((await get('/api/discover/details/anilist/anime/900010')).status).toBe(200);
  });

  it('answers 502 when the provider fails, and asks again next time', async () => {
    const { get, tmdbFake } = await start();
    tmdbFake.failure = new PluginError('unreachable', 'TMDB is down');
    expect((await get('/api/discover/details/tmdb/film/900001')).status).toBe(502);
    tmdbFake.failure = undefined;
    expect((await get('/api/discover/details/tmdb/film/900001')).status).toBe(200);
  });
});

describe('GET /api/discover/people/:provider/:id', () => {
  it("lists a person's titles from that provider, each once, in the provider's order", async () => {
    const { get } = await start();
    const { status, body } = await get('/api/discover/people/tmdb/910001');
    expect(status).toBe(200);
    const person = metadataRoutes.person.responses[200].parse(body);
    expect(person).toMatchObject({
      provider: 'tmdb',
      personId: '910001',
      name: 'Ada Fernwood',
      biography: 'A made-up actor.',
      photoUrl: imagePath,
    });
    expect(person.credits.map(({ item, role, knownFor }) => [item.title, role, knownFor])).toEqual([
      ['Harbour Lights', 'Nell Harper', true],
      ['The Lantern Keeper', 'Mara Quill', true],
    ]);
  });

  it('finds an AniList voice actor', async () => {
    const { get } = await start();
    const person = metadataRoutes.person.responses[200].parse(
      (await get('/api/discover/people/anilist/930001')).body,
    );
    expect(person.credits.map(({ item }) => item.title)).toEqual(['The Cloud Traveller']);
  });

  it('answers 404 for someone the provider lacks, and 503 without a TMDB key', async () => {
    expect((await (await start()).get('/api/discover/people/tmdb/5')).status).toBe(404);
    expect((await (await start({ tmdb: false })).get('/api/discover/people/tmdb/5')).status).toBe(
      503,
    );
  });
});

describe('the TMDB rule', () => {
  it("refuses the server's internal token, which MCP and chat tools call the API with", async () => {
    const { get, internalToken } = await start();
    const headers = { authorization: `Bearer ${internalToken()}` };
    expect((await get('/api/discover/details/tmdb/film/900001', headers)).status).toBe(403);
    expect((await get('/api/discover/people/tmdb/910001', headers)).status).toBe(403);
    // The token still works elsewhere.
    expect((await get('/api/library', headers)).status).toBe(200);
  });

  it('would be held back by the MCP guard, should a tool ever pass it on', async () => {
    const { get } = await start();
    const details = (await get('/api/discover/details/tmdb/film/900001')).body;
    const person = (await get('/api/discover/people/tmdb/910001')).body;
    expect(findTmdbData(details)).toBeDefined();
    expect(findTmdbData(person)).toBeDefined();
  });

  it('is not called by any MCP or chat tool', () => {
    const root = join(import.meta.dirname, '../../../../..');
    const folders = [join(root, 'packages/mcp/src'), join(root, 'apps/server/src/routes/chat')];
    const sources = folders.flatMap((folder) =>
      readdirSync(folder, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
        .map((file) => ({ file, text: readFileSync(join(folder, file), 'utf8') })),
    );
    expect(sources.length).toBeGreaterThan(10);
    const forbidden = /metadata\.(?:details|person)\b|\/api\/discover\/(?:details|people)/;
    expect(sources.filter(({ text }) => forbidden.test(text)).map(({ file }) => file)).toEqual([]);
  });
});
