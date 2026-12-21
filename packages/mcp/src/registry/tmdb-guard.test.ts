import { describe, expect, it } from 'vitest';
import { findTmdbData } from './tmdb-guard.js';

describe('findTmdbData', () => {
  it('finds TMDB fields, ids and addresses, also inside JSON text', () => {
    expect(findTmdbData({ items: [{ title: 'x', posterUrl: 'u' }] })).toBe('items.0.posterUrl');
    expect(findTmdbData({ externalIds: { tmdb: '1' } })).toBe('externalIds.tmdb');
    expect(findTmdbData({ link: 'https://www.themoviedb.org/movie/1' })).toBe('link');
    expect(findTmdbData({ text: '{"Overview":"a"}' })).toBe('text.Overview');
    expect(findTmdbData('see https://image.tmdb.org/t/p/w500/a.jpg')).toBe('(text)');
  });

  it('lets release names, ids and other text through', () => {
    expect(
      findTmdbData({
        content: [{ type: 'text', text: '{"release":"Dune.2021.2160p.WEB-DL","id":"r1"}' }],
        structuredContent: { release: 'Dune.2021.2160p.WEB-DL', externalIds: { anilist: '5' } },
      }),
    ).toBeUndefined();
    expect(findTmdbData({ text: '{not json' })).toBeUndefined();
    expect(findTmdbData(['overview'])).toBeUndefined();
    expect(findTmdbData(null)).toBeUndefined();
  });
});
