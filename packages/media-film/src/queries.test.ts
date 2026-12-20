import { expect, it } from 'vitest';
import { buildFilmQueries } from './queries.js';
import { filmItem } from './testing/film.js';

it('searches by ids, title and year first, then other titles', () => {
  const item = filmItem({
    title: 'Amélie',
    year: 2001,
    originalTitle: "Le Fabuleux Destin d'Amélie Poulain",
    alternativeTitles: ['Amelie', 'Amelie from Montmartre', 'Die fabelhafte Welt der Amélie', 'X'],
    externalIds: { tmdb: '194', imdb: 'tt0211915' },
  });
  expect(buildFilmQueries(item, { kind: 'title' })).toEqual([
    {
      mediaType: 'film',
      kind: 'film',
      title: 'Amélie',
      year: 2001,
      externalIds: { imdb: 'tt0211915', tmdb: '194' },
    },
    { mediaType: 'film', kind: 'film', title: "Le Fabuleux Destin d'Amélie Poulain", year: 2001 },
    // "Amelie" is the same title as "Amélie".
    { mediaType: 'film', kind: 'film', title: 'Amelie from Montmartre', year: 2001 },
    { mediaType: 'film', kind: 'film', title: 'Die fabelhafte Welt der Amélie', year: 2001 },
  ]);
});

it('leaves out what the film lacks', () => {
  const item = filmItem({ title: 'Untitled', externalIds: { tvdb: '1' } });
  expect(buildFilmQueries(item, { kind: 'title' })).toEqual([
    { mediaType: 'film', kind: 'film', title: 'Untitled' },
  ]);
});

it('has nothing for a season', () => {
  expect(
    buildFilmQueries(filmItem({ title: 'Heat' }), { kind: 'season', seasonNumber: 1 }),
  ).toEqual([]);
});
