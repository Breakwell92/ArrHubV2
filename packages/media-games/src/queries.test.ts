import { describe, expect, it } from 'vitest';
import { buildGameQueries } from './queries.js';
import { gameItem } from './testing/game.js';

describe('buildGameQueries', () => {
  it('searches each platform by text, the main title first', () => {
    const item = gameItem({
      title: 'Starfall Odyssey: Definitive Edition',
      originalTitle: 'Hoshifuri Odyssey',
      alternativeTitles: ['Starfall Odyssey Definitive Edition', 'SO:DE'],
    });
    expect(buildGameQueries(item, { kind: 'title' }, ['switch', 'ps4'])).toEqual([
      {
        mediaType: 'game',
        kind: 'text',
        text: 'Starfall Odyssey: Definitive Edition',
        platform: 'switch',
      },
      {
        mediaType: 'game',
        kind: 'text',
        text: 'Starfall Odyssey: Definitive Edition',
        platform: 'ps4',
      },
      { mediaType: 'game', kind: 'text', text: 'starfall odyssey', platform: 'switch' },
      { mediaType: 'game', kind: 'text', text: 'starfall odyssey', platform: 'ps4' },
      { mediaType: 'game', kind: 'text', text: 'Hoshifuri Odyssey', platform: 'switch' },
      { mediaType: 'game', kind: 'text', text: 'Hoshifuri Odyssey', platform: 'ps4' },
    ]);
  });

  it('searches every game category without a platform', () => {
    expect(buildGameQueries(gameItem({ title: 'Starfall' }), { kind: 'title' }, [])).toEqual([
      { mediaType: 'game', kind: 'text', text: 'Starfall' },
    ]);
  });

  it('has nothing for a season or an episode', () => {
    expect(
      buildGameQueries(gameItem({ title: 'Starfall' }), { kind: 'season', seasonNumber: 1 }, [
        'switch',
      ]),
    ).toEqual([]);
  });
});
