import type { MetadataAlbumEdition } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { albumOf, mainRelease, posterOf, releaseDetailsOf } from './map.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const release = (n: number, fields: Partial<MetadataAlbumEdition>): MetadataAlbumEdition => ({
  id: id(n),
  title: 'Album',
  status: 'Official',
  formats: ['CD'],
  discCount: 1,
  trackCount: 10,
  ...fields,
});

describe('mainRelease', () => {
  it('prefers official editions with the usual track count', () => {
    const chosen = mainRelease([
      release(1, { status: 'Bootleg', date: '1990-01-01' }),
      release(2, { date: '1995-01-01', trackCount: 12 }),
      release(3, { date: '1996-01-01' }),
      release(4, { date: '1997-01-01' }),
    ]);
    expect(chosen?.id).toBe(id(3));
  });

  it('prefers fewer discs, then the earliest date, with partial dates after full ones', () => {
    const chosen = mainRelease([
      release(1, { date: '1997-01-01', discCount: 2 }),
      release(2, { date: '1997' }),
      release(3, { date: '1997-06-16' }),
      release(4, {}),
    ]);
    expect(chosen?.id).toBe(id(3));
  });

  it('falls back to unofficial editions, and to nothing', () => {
    expect(mainRelease([release(1, { status: 'Promotion' })])?.id).toBe(id(1));
    expect(mainRelease([release(1, { trackCount: 0 })])).toBeUndefined();
    expect(mainRelease([])).toBeUndefined();
  });
});

describe('albumOf', () => {
  it('keeps only whole dates and years MusicBrainz could mean', () => {
    const album = (date: string) =>
      albumOf({ id: id(1), title: 'A', 'first-release-date': date })?.title;
    expect(album('1997-05')).toMatchObject({ year: 1997 });
    expect(album('1997-05')).not.toHaveProperty('releaseDate');
    expect(album('')).not.toHaveProperty('year');
    expect(album('0001-01-01')).not.toHaveProperty('year');
  });

  it('skips an album without a title', () => {
    expect(albumOf({ id: id(1), title: ' ' })).toBeUndefined();
  });
});

describe('releaseDetailsOf', () => {
  it('numbers discs by position, and leaves out hidden pregap tracks', () => {
    const details = releaseDetailsOf({
      id: id(1),
      title: 'A',
      media: [
        {
          position: null,
          tracks: [
            { id: id(2), position: 0, title: 'Hidden', length: 1000 },
            {
              id: id(3),
              position: 1,
              title: null,
              recording: { id: id(4), title: 'From recording', length: 61_400 },
            },
          ],
        },
      ],
    });
    expect(details.tracks).toEqual([
      {
        discNumber: 1,
        trackNumber: 1,
        title: 'From recording',
        lengthSeconds: 61,
        recordingId: id(4),
      },
    ]);
  });
});

describe('posterOf', () => {
  it('takes the front cover, at 500 pixels when there is that size', () => {
    expect(
      posterOf({
        images: [
          { front: false, image: 'https://example.org/back.jpg' },
          { front: true, image: 'https://example.org/front.png' },
        ],
      }),
    ).toBe('https://example.org/front.png');
    expect(posterOf({ images: [] })).toBeUndefined();
  });
});
