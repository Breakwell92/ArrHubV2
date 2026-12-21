import type { IndexerResult, Search } from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { startSearchServer } from '../../search/testing.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// Made-up release names.
const names = [
  'Starfall.Odyssey.NSW-VENOM',
  'Starfall.Odyssey.EUR-GRP',
  'Starfall.Odyssey.PS4-DUPLEX',
  'Starfall.Odyssey.Update.v1.0.2.NSW-VENOM',
];

describe('searching for a game', () => {
  it('asks only the categories mapped to the platform, and keeps to it', async () => {
    const server = await startSearchServer();
    cleanups.push(() => server.app.close());
    const { database, registry, send, finished } = server;
    const stored = database.indexers.create({
      name: 'Made-up tracker',
      kind: 'torznab',
      baseUrl: 'https://indexer.example/api',
      enabled: true,
      priority: 10,
      minSeeders: 1,
      useFlareSolverr: false,
      apiKey: '',
    });
    const results = names.map((releaseName, index): IndexerResult => ({
      releaseName,
      indexerId: stored.id,
      downloadUrl: `magnet:?xt=urn:btih:${String(index).repeat(40)}`,
      sizeBytes: 4 * 1024 ** 3,
      seeders: 20,
      categories: [1000],
      attributes: {},
    }));
    const tracker = new FakeIndexerProvider({
      indexerId: stored.id,
      capabilities: {
        categories: [
          { id: 1000, name: 'Console', mediaTypes: ['game'], platforms: ['ps4'] },
          { id: 1090, name: 'Console/Other', mediaTypes: ['game'], platforms: ['snes'] },
        ],
        filmIds: [],
        episodeIds: [],
      },
      results,
    });
    registry.indexers.register(tracker);
    // The settings say Switch games are in Console/Other on this tracker.
    database.gameCategories.set(stored.id, 1090, ['switch', 'snes']);

    const game = database.titles.create({
      mediaType: 'game',
      title: 'Starfall Odyssey',
      year: 2019,
      alternativeTitles: [],
      externalIds: { igdb: '1942' },
      monitored: true,
      waitForMatch: false,
      languagePreference: 'any',
    });
    database.gamePlatforms.set(game.id, [
      { platform: 'switch', monitored: true },
      { platform: 'ps4', monitored: true },
    ]);

    const started = await send('POST', '/api/searches', { titleId: game.id, platform: 'switch' });
    expect(started.status).toBe(202);
    const search = await finished((started.body as Search).id);

    const asked = tracker.calls
      .filter(({ method }) => method === 'search')
      .map(({ args }) => args[0]);
    expect(asked).toEqual([
      {
        mediaType: 'game',
        kind: 'text',
        text: 'Starfall Odyssey',
        platform: 'switch',
        categories: [1090],
      },
    ]);
    const name = (id: string) => search.releases.find((release) => release.id === id)?.releaseName;
    expect(search.entries.map(({ releaseId }) => name(releaseId)).toSorted()).toEqual([
      'Starfall.Odyssey.EUR-GRP',
      'Starfall.Odyssey.NSW-VENOM',
    ]);
    expect(
      search.rejected.map(({ releaseId, code }) => [name(releaseId), code]).toSorted(),
    ).toEqual([
      ['Starfall.Odyssey.PS4-DUPLEX', 'wrong_title'],
      ['Starfall.Odyssey.Update.v1.0.2.NSW-VENOM', 'wrong_title'],
    ]);
    // The name says no platform, so it is the one searched for.
    const bare = search.releases.find(
      ({ releaseName }) => releaseName === 'Starfall.Odyssey.EUR-GRP',
    );
    expect(bare?.parsed).toMatchObject({ platform: 'switch', game: { regions: ['europe'] } });
  });
});
