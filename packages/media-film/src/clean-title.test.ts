import { expect, it } from 'vitest';
import { cleanFilmTitle } from './clean-title.js';

it.each([
  ['The Lord of the Rings: The Return of the King', 'Lord.of.the.Rings.Return.of.the.King'],
  ['Fast & Furious', 'Fast and Furious'],
  ['Amélie', 'Amelie'],
  ['Schindler’s List', "Schindler's List"],
  ['Die Brücke', 'Die Bruecke'],
  ['Face/Off', 'Face Off'],
])('treats %s and %s as one title', (left, right) => {
  expect(cleanFilmTitle(left)).toBe(cleanFilmTitle(right));
});

it('keeps a title that is only a number, and a small word at the end', () => {
  expect(cleanFilmTitle('1917')).toBe('1917');
  expect(cleanFilmTitle('The Others')).toBe('others');
  expect(cleanFilmTitle('Them!')).toBe('them');
  expect(cleanFilmTitle('A')).toBe('a');
});

it('tells different titles apart', () => {
  expect(cleanFilmTitle('Dune')).not.toBe(cleanFilmTitle('Dune Part Two'));
});
