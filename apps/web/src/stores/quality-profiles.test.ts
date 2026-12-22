import type { QualityProfile } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { profileGroups, profilesFor } from './quality-profiles';

const profile = (name: string, mediaType?: QualityProfile['mediaType']) =>
  ({ id: name, name, ...(mediaType && { mediaType }) }) as unknown as QualityProfile;

const filmHd = profile('Films HD-1080p', 'film');
const seriesHd = profile('Series HD-1080p', 'series');
const animeHd = profile('Anime HD-1080p', 'anime');
const mine = profile('Mine');
const lossless = profile('Lossless', 'music');
const all = [animeHd, filmHd, mine, seriesHd];

describe('profilesFor', () => {
  it("gives a type's own profiles, then those with no type", () => {
    expect(profilesFor(all, 'film')).toEqual([filmHd, mine]);
    expect(profilesFor(all, 'series')).toEqual([seriesHd, mine]);
    expect(profilesFor(all, 'game')).toEqual([mine]);
  });

  it('gives music only its own, as a profile with no type holds video qualities', () => {
    expect(profilesFor([...all, lossless], 'music')).toEqual([lossless]);
    expect(profilesFor(all, 'music')).toEqual([]);
    expect(profilesFor([...all, lossless], 'film')).toEqual([filmHd, mine]);
  });
});

describe('profileGroups', () => {
  it('groups by type in the order asked, with the rest last and empty groups left out', () => {
    expect(profileGroups(all, ['film', 'series'])).toEqual([
      { mediaType: 'film', profiles: [filmHd] },
      { mediaType: 'series', profiles: [seriesHd] },
      { mediaType: undefined, profiles: [animeHd, mine] },
    ]);
    expect(profileGroups([filmHd], ['film', 'series', 'anime'])).toEqual([
      { mediaType: 'film', profiles: [filmHd] },
    ]);
  });
});
