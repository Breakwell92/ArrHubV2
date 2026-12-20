import { expect, it } from 'vitest';
import { makeDefault, pathProblem } from './folders';

it('takes whole paths on Linux and Windows', () => {
  expect(pathProblem('/media/films')).toBeUndefined();
  expect(pathProblem('D:\\Media\\Films')).toBeUndefined();
  expect(pathProblem('\\\\nas\\media')).toBeUndefined();
  expect(pathProblem('media/films')).toMatch(/whole path/);
  expect(pathProblem('  ')).toMatch(/Give a path/);
});

it('makes a folder the default by putting it first for its type', () => {
  const films = { mediaType: 'film' as const, path: '/media/films' };
  const series = { mediaType: 'series' as const, path: '/media/series' };
  const moreFilms = { mediaType: 'film' as const, path: '/media/films-4k' };
  expect(makeDefault([films, series, moreFilms], moreFilms)).toEqual([moreFilms, films, series]);
  expect(makeDefault([series, films], films)).toEqual([series, films]);
});
