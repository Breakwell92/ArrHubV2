import { describe, expect, it } from 'vitest';
import { cleanSeriesTitle } from './clean-title.js';

describe('cleanSeriesTitle', () => {
  it.each([
    ["Grey's Anatomy", 'Greys.Anatomy'],
    ['Law & Order: Special Victims Unit', 'Law.and.Order.Special.Victims.Unit'],
    ['The Office', 'the office'],
    ['Pokémon', 'Pokemon'],
    ['House of the Dragon', 'House.Dragon'],
    ['3%', '3 percent'],
  ])('%s matches %s', (left, right) => {
    expect(cleanSeriesTitle(left)).toBe(cleanSeriesTitle(right));
  });

  it('keeps a leading article and a title made only of digits', () => {
    expect(cleanSeriesTitle('The Office')).toBe('theoffice');
    expect(cleanSeriesTitle('24')).toBe('24');
    expect(cleanSeriesTitle('Office')).not.toBe(cleanSeriesTitle('The Office'));
  });
});
