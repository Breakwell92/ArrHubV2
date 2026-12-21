import { describe, expect, it } from 'vitest';
import { buildMusicQueries } from './queries.js';
import { albumItem } from './testing/music.js';

const texts = (...args: Parameters<typeof buildMusicQueries>) =>
  buildMusicQueries(...args).map((query) => {
    expect(query).toMatchObject({ mediaType: 'music', kind: 'text' });
    return query.kind === 'text' ? query.text : '';
  });

describe('buildMusicQueries', () => {
  it('searches the artist and album, then the discography', () => {
    const { item, facts } = albumItem(
      { title: 'Glass Harbour (Deluxe Edition)' },
      [],
      'The Paper Kites & Friends',
    );
    expect(texts(item, facts)).toEqual([
      'the paper kites and friends glass harbour deluxe edition',
      'the paper kites and friends glass harbour',
      'the paper kites and friends discography',
    ]);
  });

  it('searches a self-titled album by its name once', () => {
    const { item, facts } = albumItem({ title: 'Northbound' }, [], 'Northbound');
    expect(texts(item, facts)).toEqual(['northbound', 'northbound discography']);
  });

  it('searches the album alone without an artist, or for various artists', () => {
    const { item } = albumItem({ title: "Summer '99 Mix" });
    expect(texts(item, undefined)).toEqual(['summer 99 mix']);
    const various = albumItem({ title: 'Night Drive' }, [], 'Various Artists');
    expect(texts(various.item, various.facts)).toEqual(['night drive']);
  });
});
