import { describe, expect, it } from 'vitest';
import { partNamed, startsTitle, withoutPart } from './titles.js';

describe('withoutPart', () => {
  it('takes a part or cour off the end of a title', () => {
    expect(withoutPart('Shingeki no Kyojin - The Final Season Part 2')).toBe(
      'Shingeki no Kyojin - The Final Season',
    );
    expect(withoutPart('Mushoku Tensei 2nd Cour')).toBe('Mushoku Tensei');
    expect(withoutPart('Title: Part II')).toBe('Title');
  });

  it('leaves a part inside a title, and a title that is only a part', () => {
    expect(withoutPart('JoJo no Kimyou na Bouken Part 5: Ougon no Kaze')).toBeUndefined();
    expect(withoutPart('Part 2')).toBeUndefined();
    expect(withoutPart('Sousou no Frieren')).toBeUndefined();
  });
});

describe('partNamed', () => {
  it('reads the first part a title names', () => {
    expect(partNamed(['Shingeki no Kyojin 3 Part 2', 'Attack on Titan Season 3 Part 2'])).toBe(2);
    expect(partNamed(['Shingeki no Kyojin 3'])).toBeUndefined();
  });
});

describe('startsTitle', () => {
  it('matches the start of a title in whole words, without punctuation or small words', () => {
    expect(startsTitle('Attack on Titan', 'Attack on Titan Final Season')).toBe(true);
    expect(
      startsTitle(
        'Bleach Thousand-Year Blood War',
        'BLEACH: Thousand-Year Blood War - The Calamity',
      ),
    ).toBe(true);
    expect(startsTitle('Mushoku Tensei', 'Mushoku Tensei III: Isekai Ittara Honki Dasu')).toBe(
      true,
    );
  });

  it('needs more after the start, and whole words', () => {
    expect(startsTitle('Attack on Titan', 'Attack on Titan')).toBe(false);
    expect(startsTitle('Bleach', 'Bleachers')).toBe(false);
    expect(startsTitle('', 'Bleach')).toBe(false);
    expect(startsTitle('Titan', 'Attack on Titan')).toBe(false);
  });
});
