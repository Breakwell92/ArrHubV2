import { describe, expect, it } from 'vitest';
import { buildAnimeQueries } from './queries.js';
import { animeItem, episode, episodes } from './testing/anime.js';

const frieren = animeItem(
  {
    title: 'Frieren: Beyond Journey’s End',
    originalTitle: '葬送のフリーレン',
    alternativeTitles: ['Sousou no Frieren', 'Frieren at the Funeral'],
    externalIds: { anilist: '154587', tvdb: '424536' },
  },
  episodes(28),
);
const texts = (queries: ReturnType<typeof buildAnimeQueries>) =>
  queries.flatMap((query) => (query.kind === 'text' ? [query.text] : []));

describe('buildAnimeQueries', () => {
  it('searches an episode by season, then absolute number, by every name but the native one', () => {
    const queries = buildAnimeQueries(frieren, { kind: 'episode', episode: episode(1, 5) });
    expect(queries[0]).toEqual({
      mediaType: 'anime',
      kind: 'episode',
      title: 'Frieren: Beyond Journey’s End',
      season: 1,
      episode: 5,
      externalIds: { tvdb: '424536' },
    });
    expect(queries.every((query) => query.mediaType === 'anime')).toBe(true);
    expect(texts(queries)).toEqual([
      'Frieren: Beyond Journey’s End 05',
      'Sousou no Frieren 05',
      'Frieren at the Funeral 05',
    ]);
    expect(JSON.stringify(queries)).not.toContain('葬送');
  });

  it("also searches a sequel's episode by its number within the season", () => {
    const sequel = animeItem({ title: 'Sousou no Frieren 2nd Season' }, episodes(10, 2, 28));
    const target = sequel.episodes[4];
    if (!target) throw new Error('missing');
    expect(texts(buildAnimeQueries(sequel, { kind: 'episode', episode: target }))).toEqual([
      'Sousou no Frieren 2nd Season 33',
      'Sousou no Frieren 2nd Season 05',
    ]);
  });

  it('searches a season and the whole anime with batch searches', () => {
    expect(texts(buildAnimeQueries(frieren, { kind: 'season', seasonNumber: 1 }))).toEqual([
      'Frieren: Beyond Journey’s End batch',
      'Sousou no Frieren batch',
      'Frieren at the Funeral batch',
    ]);
    const whole = buildAnimeQueries(frieren, { kind: 'title' });
    expect(whole.filter((query) => query.kind === 'episode')).toHaveLength(3);
    expect(texts(whole)).toHaveLength(3);
  });

  it('searches a film by name, and nothing when nothing is monitored', () => {
    const film = animeItem({ title: 'Your Name.', alternativeTitles: ['Kimi no Na wa.'] }, [
      episode(1, 1),
    ]);
    expect(texts(buildAnimeQueries(film, { kind: 'title' }))).toEqual([
      'Your Name. batch',
      'Kimi no Na wa. batch',
      'Your Name.',
      'Kimi no Na wa.',
    ]);
    const unmonitored = animeItem({ title: 'Show' }, [episode(1, 1, { monitored: false })]);
    expect(buildAnimeQueries(unmonitored, { kind: 'title' })).toEqual([]);
  });
});
