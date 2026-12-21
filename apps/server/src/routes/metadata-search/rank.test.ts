import type { MetadataTitle } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { rank, splitYear } from './rank.js';

const now = new Date('2026-12-21T12:00:00Z');

const title = (name: string, id: string, extra: Partial<MetadataTitle> = {}): MetadataTitle => ({
  mediaType: 'film',
  title: name,
  externalIds: { tmdb: id },
  alternativeTitles: [],
  ...extra,
});

describe('splitYear', () => {
  it('takes a year off the end of the query', () => {
    expect(splitYear(' Dune 2021 ', now)).toEqual({ query: 'Dune 2021', text: 'Dune', year: 2021 });
    expect(splitYear('Dune (1984)', now)).toEqual({
      query: 'Dune (1984)',
      text: 'Dune',
      year: 1984,
    });
  });

  it('keeps a number that is the name, or too far ahead to be a year', () => {
    expect(splitYear('1917', now)).toEqual({ query: '1917', text: '1917' });
    expect(splitYear('Blade Runner 2049', now)).toEqual({
      query: 'Blade Runner 2049',
      text: 'Blade Runner 2049',
    });
    expect(splitYear('Dune', now)).toEqual({ query: 'Dune', text: 'Dune' });
  });
});

describe('rank', () => {
  const names = (titles: MetadataTitle[]) => titles.map((found) => found.title);

  it('takes each provider in turn when nothing matches exactly', () => {
    const films = [title('Dune Part Two', '1'), title('Dune Drifter', '2')];
    const series = [title('Dune: Prophecy', '3', { mediaType: 'series' })];
    expect(names(rank(splitYear('dun', now), [films, series]))).toEqual([
      'Dune Part Two',
      'Dune: Prophecy',
      'Dune Drifter',
    ]);
  });

  it('puts an exact title first, ignoring case, accents and punctuation', () => {
    const films = [title('Amélie in Paris', '1'), title('Amélie!', '2')];
    const anime = [title('Amelie', '3', { mediaType: 'anime', externalIds: { anilist: '3' } })];
    expect(names(rank(splitYear('amelie', now), [films, anime]))).toEqual([
      'Amelie',
      'Amélie!',
      'Amélie in Paris',
    ]);
  });

  it('matches original and alternative titles too', () => {
    const films = [
      title('Spirited Away 2', '1'),
      title('Spirited Away', '2', { originalTitle: '千と千尋の神隠し' }),
    ];
    expect(names(rank(splitYear('千と千尋の神隠し', now), [films]))).toEqual([
      'Spirited Away',
      'Spirited Away 2',
    ]);
  });

  it('puts the year asked for after an exact title', () => {
    const films = [
      title('Dune', '1', { year: 1984 }),
      title('Dune Drifter', '2', { year: 2021 }),
      title('Dune', '3', { year: 2021 }),
    ];
    expect(
      rank(splitYear('Dune 2021', now), [films]).map(({ externalIds }) => externalIds.tmdb),
    ).toEqual(['3', '1', '2']);
  });

  it('keeps a title two providers both give once', () => {
    const films = [title('Dune', '1')];
    expect(rank(splitYear('Dune', now), [films, films])).toHaveLength(1);
  });
});
