import { describe, expect, it } from 'vitest';
import { cleanGameTitle, withoutEdition } from './clean-title.js';

describe('cleanGameTitle', () => {
  it('matches dotted names, Roman numerals and small words', () => {
    expect(cleanGameTitle('Starfall Odyssey II: The Return')).toBe(
      cleanGameTitle('Starfall.Odyssey.2.Return'),
    );
    expect(cleanGameTitle('Pokémon-like Quest & Friends')).toBe('pokemonlikequestfriends');
    expect(cleanGameTitle('The Witness')).toBe(cleanGameTitle('Witness'));
  });

  it('leaves a Roman numeral that starts the title', () => {
    expect(cleanGameTitle('X Rebirth')).toBe('xrebirth');
  });
});

describe('withoutEdition', () => {
  it.each([
    ['Starfall Odyssey Game of the Year Edition', 'starfall odyssey'],
    ['Starfall Odyssey GOTY', 'starfall odyssey'],
    ['Starfall Odyssey: Definitive Edition', 'starfall odyssey'],
    ['Starfall Odyssey Deluxe', 'starfall odyssey'],
  ])('takes the edition off %s', (title, rest) => {
    expect(withoutEdition(title)).toBe(rest);
  });

  it('keeps a title that is only an edition word', () => {
    expect(withoutEdition('Edition')).toBe('Edition');
    expect(withoutEdition('Starfall Odyssey Remastered')).toBe('Starfall Odyssey Remastered');
  });
});
