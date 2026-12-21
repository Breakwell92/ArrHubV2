import { musicReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { matchMusicRelease } from './match.js';
import { albumItem } from './testing/music.js';

const { item, facts } = albumItem(
  { title: 'Glass Harbour', year: 2019 },
  [['Low Tide', 'Lanterns']],
  'Paper Lanterns',
);
const match = (name: string, album = item, albumFacts = facts) =>
  matchMusicRelease(musicReleaseParser.parse(name), album, albumFacts);

describe('matchMusicRelease', () => {
  it.each([
    'Paper Lanterns - Glass Harbour (2019) [FLAC]',
    'Paper_Lanterns-Glass_Harbour-WEB-2019-GRP',
    'Paper Lanterns - Glass Harbour (Deluxe Edition) (2019) [MP3 320]',
    'The Paper Lanterns - Glass Harbour [2020 Reissue] [FLAC 24-96]',
  ])('takes %s with every track', (name) => {
    expect(match(name)).toEqual({ matches: true, episodes: item.episodes });
  });

  it.each([
    ['Paper Lanterns - Other Shores (2019) [FLAC]', 'a different album: Other Shores'],
    ['Other Band - Glass Harbour (2019) [FLAC]', 'a different artist: Other Band'],
    ['Paper Lanterns - Glass Harbour (2015) [FLAC]', 'from before the album came out: 2015'],
  ])('refuses %s', (name, reason) => {
    expect(match(name)).toEqual({ matches: false, reason });
  });

  it('allows a year one early, as a year read from a pre-release can be', () => {
    expect(match('Paper Lanterns - Glass Harbour (2018) [FLAC]').matches).toBe(true);
  });

  it("takes the artist's discography when it spans the album", () => {
    expect(match('Paper Lanterns - Discography (2010-2023) [FLAC]').matches).toBe(true);
    expect(match('Paper Lanterns - Discography [MP3 V0]').matches).toBe(true);
    expect(match('Paper Lanterns - Discography (2001-2008) [FLAC]')).toMatchObject({
      matches: false,
    });
    expect(match('Other Band - Discography (2010-2023) [FLAC]')).toEqual({
      matches: false,
      reason: 'a discography of another artist: Other Band',
    });
  });

  it('finds the album when the scene name hides where the artist ends', () => {
    const hyphen = albumItem({ title: 'Blue Hours', year: 2021 }, [['One']], 'Jay-Bird');
    expect(match('Jay-Bird-Blue_Hours-WEB-2021-GRP', hyphen.item, hyphen.facts).matches).toBe(true);
    expect(match('Jay-Bird-Blue_Hours_Again-WEB-2021-GRP', hyphen.item, hyphen.facts).matches).toBe(
      false,
    );
  });

  it('matches by album alone when the artist is not known', () => {
    const alone = (name: string) =>
      matchMusicRelease(musicReleaseParser.parse(name), item, undefined);
    expect(alone('Anyone - Glass Harbour (2019) [FLAC]').matches).toBe(true);
    expect(alone('Anyone - Discography [FLAC]')).toEqual({
      matches: false,
      reason: 'a discography without an artist to check',
    });
  });
});
