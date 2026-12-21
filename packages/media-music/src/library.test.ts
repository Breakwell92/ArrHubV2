import { MetadataAlbumSchema, TitleSchema } from '@arrhub/contracts';
import type { MetadataAlbumEdition, MetadataAlbumEditionDetails } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { albumAirDate, albumStatus, mainEdition, newAlbum, planTracks, tagsOf } from './library.js';

const rgid = 'b1392450-e666-3926-a536-22c65f834433';
const found = MetadataAlbumSchema.parse({
  title: {
    mediaType: 'music',
    title: 'The Glass Harbour',
    year: 2019,
    alternativeTitles: [],
    externalIds: { musicbrainz: rgid },
  },
  artist: 'Paper Lanterns',
  artistIds: ['a74b1b7f-71a5-4011-9441-d0b5e4122711'],
  secondaryTypes: [],
});

describe('newAlbum', () => {
  it('is a music title that any language suits', () => {
    const album = newAlbum(found, { monitored: false });
    expect(album).toMatchObject({
      mediaType: 'music',
      title: 'The Glass Harbour',
      sortTitle: 'Glass Harbour',
      year: 2019,
      monitored: false,
      languagePreference: 'any',
      externalIds: { musicbrainz: rgid },
    });
    const at = '2026-12-21T10:00:00.000Z';
    expect(() =>
      TitleSchema.parse({ ...album, id: rgid, createdAt: at, updatedAt: at }),
    ).not.toThrow();
  });
});

const edition = (id: string, fields: Partial<MetadataAlbumEdition>): MetadataAlbumEdition => ({
  id: `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
  title: 'Glass Harbour',
  status: 'Official',
  formats: ['CD'],
  discCount: 1,
  trackCount: 10,
  ...fields,
});

describe('mainEdition', () => {
  it('takes the usual track count, then the fewest discs, then the earliest', () => {
    const chosen = mainEdition([
      edition('1', { trackCount: 14, date: '2019' }),
      edition('2', { date: '2020-05-01' }),
      edition('3', { date: '2019-03-01' }),
      edition('4', { discCount: 2, date: '2018' }),
      edition('5', { status: 'Bootleg', date: '2017', trackCount: 3 }),
    ]);
    expect(chosen?.id.endsWith('3')).toBe(true);
    expect(mainEdition([])).toBeUndefined();
  });
});

describe('planTracks', () => {
  it('numbers the tracks across the discs', () => {
    const details: MetadataAlbumEditionDetails = {
      ...edition('1', { discCount: 2, trackCount: 3 }),
      artistIds: [],
      tracks: [
        { discNumber: 2, trackNumber: 1, title: 'Evening', artist: 'Paper Lanterns feat. Guest' },
        { discNumber: 1, trackNumber: 1, title: 'Morning', lengthSeconds: 200, number: 'A1' },
        { discNumber: 1, trackNumber: 2, title: 'Road' },
      ],
    };
    expect(planTracks(details)).toEqual([
      {
        position: 1,
        discNumber: 1,
        trackNumber: 1,
        title: 'Morning',
        lengthSeconds: 200,
        number: 'A1',
      },
      { position: 2, discNumber: 1, trackNumber: 2, title: 'Road' },
      {
        position: 3,
        discNumber: 2,
        trackNumber: 1,
        title: 'Evening',
        artist: 'Paper Lanterns feat. Guest',
      },
    ]);
  });
});

describe('album status and dates', () => {
  it('is downloaded once every track has a file', () => {
    expect(albumStatus({ monitored: true }, 10, 10)).toBe('downloaded');
    expect(albumStatus({ monitored: true }, 10, 9)).toBe('wanted');
    expect(albumStatus({ monitored: false }, 10, 0)).toBe('missing');
    expect(albumStatus({ monitored: true }, 0, 1)).toBe('downloaded');
  });

  it('airs on its release date, else at the start of its year', () => {
    expect(albumAirDate({ releaseDate: '2019-05-03', year: 2019 })).toBe('2019-05-03');
    expect(albumAirDate({ year: 2019 })).toBe('2019-01-01');
    expect(albumAirDate({})).toBeUndefined();
  });
});

describe('tagsOf', () => {
  it("gives a guest's track its own artist and the album's ids only to the album artist", () => {
    const tags = tagsOf({
      album: { title: 'Glass Harbour', year: 2019, externalIds: { musicbrainz: rgid } },
      albumArtist: 'Paper Lanterns',
      albumArtistIds: ['a'],
      editionId: 'e',
      trackCount: 10,
      discCount: 1,
      track: {
        title: 'Evening',
        discNumber: 1,
        trackNumber: 3,
        artist: 'Paper Lanterns feat. Guest',
        recordingId: 'r',
      },
    });
    expect(tags).toEqual({
      title: 'Evening',
      artist: 'Paper Lanterns feat. Guest',
      albumArtist: 'Paper Lanterns',
      album: 'Glass Harbour',
      trackNumber: 3,
      trackCount: 10,
      discNumber: 1,
      discCount: 1,
      date: '2019',
      musicbrainz: {
        releaseId: 'e',
        releaseGroupId: rgid,
        recordingId: 'r',
        albumArtistIds: ['a'],
      },
    });
  });
});
