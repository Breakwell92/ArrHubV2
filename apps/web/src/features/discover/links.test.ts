import { describe, expect, it } from 'vitest';
import { detailPath, personPath } from './links';

describe('detailPath', () => {
  it('opens films and series by TMDB id, and anime by AniList id', () => {
    expect(detailPath({ mediaType: 'film', externalIds: { tmdb: '12', imdb: 'tt1' } })).toBe(
      '/discover/title/tmdb/film/12',
    );
    expect(detailPath({ mediaType: 'series', externalIds: { tmdb: '7', tvdb: '9' } })).toBe(
      '/discover/title/tmdb/series/7',
    );
    expect(detailPath({ mediaType: 'anime', externalIds: { anilist: '5', tmdb: '6' } })).toBe(
      '/discover/title/anilist/anime/5',
    );
  });

  it('has no view for a title without the id it needs', () => {
    expect(detailPath({ mediaType: 'series', externalIds: { tvdb: '9' } })).toBeUndefined();
    expect(detailPath({ mediaType: 'anime', externalIds: { tmdb: '6' } })).toBeUndefined();
    expect(detailPath({ mediaType: 'music', externalIds: { musicbrainz: 'x' } })).toBeUndefined();
  });
});

it('links a person by provider', () => {
  expect(personPath('anilist', '930001')).toBe('/discover/person/anilist/930001');
});
