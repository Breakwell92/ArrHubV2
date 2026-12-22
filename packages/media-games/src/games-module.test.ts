import { PluginError } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { gamePlaceholder } from './library.js';
import { createGamesModule } from './games-module.js';
import { fakeIgdb } from './testing/igdb.js';
import { gameItem } from './testing/game.js';

it('puts the game parts together, keeping to the platforms wanted', () => {
  const metadata = fakeIgdb();
  const games = createGamesModule({
    metadata,
    platformsOf: () => [
      { platform: 'switch', monitored: true, hasFile: false },
      { platform: 'ps4', monitored: false, hasFile: false },
    ],
  });
  expect(games.id).toBe('game');
  expect(games.metadata).toBe(metadata);

  const item = gameItem({ title: 'Starfall Odyssey', year: 2019 });
  const release = games.parser.parse('Starfall.Odyssey.NSW-VENOM');
  expect(games.matchRelease(release, item)).toEqual({ matches: true, episodes: [] });
  expect(games.matchRelease(games.parser.parse('Starfall.Odyssey.PS4-GRP'), item).matches).toBe(
    false,
  );
  expect(games.buildQueries(item, { kind: 'title' })).toEqual([
    { mediaType: 'game', kind: 'text', text: 'Starfall Odyssey', platform: 'switch' },
  ]);
  const chosen = gameItem({ title: 'Starfall Odyssey', year: 2019 }, 'ps4');
  expect(games.buildQueries(chosen, { kind: 'title' })[0]?.platform).toBe('ps4');

  const [selected] = games.selectFiles(
    [{ path: 'Starfall.Odyssey.NSW-VENOM/v.nsp', sizeBytes: 5 }],
    item,
  );
  if (!selected) throw new Error('nothing selected');
  expect(games.buildPath({ ...selected, item, release })).toBe(
    'Nintendo Switch/Starfall Odyssey (2019)/Starfall.Odyssey.NSW-VENOM/v.nsp',
  );
  // A name without a platform goes to the one platform wanted.
  const bare = games.parser.parse('Starfall Odyssey (Europe)');
  expect(games.buildPath({ ...selected, item, release: bare })).toMatch(/^Nintendo Switch\//);
});

it('files a release whose platform it cannot tell under Other', () => {
  const games = createGamesModule({ metadata: fakeIgdb() });
  const item = gameItem({ title: 'Starfall' });
  expect(
    games.buildPath({
      item,
      release: games.parser.parse('Starfall (Europe)'),
      file: { path: 'Starfall (Europe).zip', sizeBytes: 1 },
      episodes: [],
    }),
  ).toBe('Other/Starfall/Starfall (Europe).zip');
});

describe('prepare', () => {
  const stored = () => gameItem({ title: gamePlaceholder('1942') });

  it("fills in IGDB's name for a search, so the queries and matcher use it", async () => {
    const games = createGamesModule({ metadata: fakeIgdb() });
    const item = await games.prepare?.(stored(), 'search');
    if (!item) throw new Error('no prepare');
    expect(item.title).toMatchObject({ title: 'The Starfall Odyssey', year: 2019 });
    expect(
      games
        .buildQueries(item, { kind: 'title' })
        .map((query) => (query.kind === 'text' ? query.text : undefined)),
    ).toEqual(['The Starfall Odyssey']);
    const release = games.parser.parse('Starfall.Odyssey.NSW-VENOM');
    expect(games.matchRelease(release, item).matches).toBe(true);
    expect(games.matchRelease(release, stored()).matches).toBe(false);
  });

  it('throws when IGDB cannot say, rather than search for the placeholder', async () => {
    const metadata = fakeIgdb();
    metadata.fail('get', new PluginError('unreachable', 'IGDB could not be reached'));
    const games = createGamesModule({ metadata });
    await expect(games.prepare?.(stored(), 'search')).rejects.toMatchObject({
      kind: 'unreachable',
    });
    const unknown = gameItem({ title: gamePlaceholder('7'), externalIds: { igdb: '7' } });
    await expect(
      createGamesModule({ metadata: fakeIgdb() }).prepare?.(unknown, 'search'),
    ).rejects.toMatchObject({ kind: 'not_found' });
  });

  it('needs nothing from IGDB to import a game that has a folder already', async () => {
    const metadata = fakeIgdb();
    metadata.fail('get', new PluginError('unreachable', 'IGDB could not be reached'));
    const games = createGamesModule({
      metadata,
      folderOf: () => 'Starfall Odyssey (2019)',
      platformsOf: () => [{ platform: 'ps4', monitored: true, hasFile: false }],
    });
    const item = await games.prepare?.(stored(), 'import');
    if (!item) throw new Error('no prepare');
    expect(item.title.title).toBe('IGDB game 1942');
    expect(
      games.buildPath({
        item,
        release: games.parser.parse('Starfall.Odyssey.PS4-GRP'),
        file: { path: 'a.pkg', sizeBytes: 1 },
        episodes: [],
      }),
    ).toBe('PlayStation 4/Starfall Odyssey (2019)/a.pkg');
    await expect(games.prepare?.(stored(), 'search')).rejects.toBeInstanceOf(PluginError);
  });
});
