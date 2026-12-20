import type { MetadataTitle } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { expect, it } from 'vitest';
import { filmStatus, lookUpFilm, newFilm } from './library.js';

const matrix: MetadataTitle = {
  mediaType: 'film',
  title: 'The Matrix',
  year: 1999,
  releaseDate: '1999-03-31',
  runtimeMinutes: 136,
  overview: 'A hacker learns the truth.',
  externalIds: { tmdb: '603', imdb: 'tt0133093' },
  alternativeTitles: ['Matrix'],
  posterUrl: 'https://image.tmdb.org/t/p/w500/matrix.jpg',
  studios: ['Warner Bros.'],
};

it('works out the status', () => {
  expect(filmStatus({ monitored: true }, 1)).toBe('downloaded');
  expect(filmStatus({ monitored: false }, 2)).toBe('downloaded');
  expect(filmStatus({ monitored: true }, 0)).toBe('wanted');
  expect(filmStatus({ monitored: false }, 0)).toBe('missing');
});

it('looks a film up by TMDB id, then IMDb id', async () => {
  const metadata = new FakeMetadataProvider({ entries: [{ title: matrix }] });
  expect(await lookUpFilm(metadata, { tmdb: '603' })).toEqual(matrix);
  expect(await lookUpFilm(metadata, { tmdb: '1', imdb: 'tt0133093' })).toEqual(matrix);
  expect(await lookUpFilm(metadata, { tvdb: '603' })).toBeUndefined();
  expect(metadata.calls.map(({ args }) => args[0])).toEqual([
    { mediaType: 'film', source: 'tmdb', id: '603' },
    { mediaType: 'film', source: 'tmdb', id: '1' },
    { mediaType: 'film', source: 'imdb', id: 'tt0133093' },
  ]);
});

it('makes a library film from the details and the choices', () => {
  expect(
    newFilm(matrix, {
      monitored: false,
      rootFolder: '/media/films',
      languagePreference: 'original_preferred',
    }),
  ).toEqual({
    mediaType: 'film',
    title: 'The Matrix',
    sortTitle: 'Matrix',
    year: 1999,
    releaseDate: '1999-03-31',
    runtimeMinutes: 136,
    overview: 'A hacker learns the truth.',
    externalIds: { tmdb: '603', imdb: 'tt0133093' },
    alternativeTitles: ['Matrix'],
    posterUrl: 'https://image.tmdb.org/t/p/w500/matrix.jpg',
    monitored: false,
    waitForMatch: false,
    rootFolder: '/media/films',
    languagePreference: 'original_preferred',
  });
  expect(newFilm(matrix, {}).monitored).toBe(true);
  expect(newFilm({ ...matrix, title: 'Heat' }, {})).not.toHaveProperty('sortTitle');
});
