import { describe, expect, it } from 'vitest';
import { coverUrl, platformOf, releaseDateOf } from './map.js';

describe('platformOf', () => {
  it('names the platforms ArrHub knows, and calls the rest other', () => {
    expect(platformOf(6)).toBe('windows');
    expect(platformOf(167)).toBe('ps5');
    expect(platformOf(22)).toBe('game_boy');
    expect(platformOf(34)).toBe('android');
    // iOS.
    expect(platformOf(39)).toBe('other');
  });
});

describe('releaseDateOf', () => {
  it('prefers release_region and date_format to the deprecated region and category', () => {
    expect(
      releaseDateOf({
        id: 1,
        date: 1431993600,
        region: 1,
        release_region: { region: 'north_america' },
        category: 2,
        date_format: { format: 'YYYYMMMMDD' },
      }),
    ).toEqual({
      region: 'north_america',
      precision: 'day',
      date: '2015-05-19',
      year: 2015,
      month: 5,
    });
  });

  it('reads the deprecated fields when the new ones are missing', () => {
    expect(releaseDateOf({ id: 1, date: 1420070400, region: 5, category: 2 })).toEqual({
      region: 'japan',
      precision: 'year',
      year: 2015,
    });
  });

  it('gives the quarter of a date known only to the quarter, from either field', () => {
    const date = 1782864000; // 1 July 2026
    expect(releaseDateOf({ id: 1, date, region: 9, date_format: { format: 'YYYYQ3' } })).toEqual({
      region: 'korea',
      precision: 'quarter',
      year: 2026,
      quarter: 3,
    });
    expect(releaseDateOf({ id: 1, date, region: 9, category: 6 })).toMatchObject({ quarter: 4 });
  });

  it('takes a date with no format as a day, and no date as unknown', () => {
    expect(releaseDateOf({ id: 1, date: 1431993600 })).toMatchObject({
      precision: 'day',
      date: '2015-05-19',
    });
    expect(releaseDateOf({ id: 1, release_region: { region: 'atlantis' } })).toEqual({
      region: 'other',
      precision: 'unknown',
    });
  });
});

describe('coverUrl', () => {
  it('builds a cover_big address, and refuses an id that could change the path', () => {
    expect(coverUrl('co1wyy')).toBe(
      'https://images.igdb.com/igdb/image/upload/t_cover_big/co1wyy.jpg',
    );
    expect(coverUrl('../x')).toBeUndefined();
  });
});
