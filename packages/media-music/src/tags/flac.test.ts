import { describe, expect, it } from 'vitest';
import { readFlacComments, tagFlac } from './flac.js';
import type { TrackTags } from './tags.js';

const encoder = new TextEncoder();

/** A made-up FLAC file: its metadata blocks, then bytes standing for the audio frames. */
const flac = (blocks: [number, Uint8Array][], audio = Uint8Array.of(0xff, 0xf8, 1, 2, 3)) => {
  const parts: Uint8Array[] = [encoder.encode('fLaC')];
  blocks.forEach(([type, body], index) => {
    const last = index === blocks.length - 1 ? 0x80 : 0;
    parts.push(
      Uint8Array.of(last | type, body.length >> 16, (body.length >> 8) & 0xff, body.length & 0xff),
      body,
    );
  });
  parts.push(audio);
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

const comment = (vendor: string, comments: string[]) => {
  const parts = [vendor, ...comments].map((text) => encoder.encode(text));
  const body = new Uint8Array(4 + parts.reduce((total, part) => total + 4 + part.length, 0));
  const view = new DataView(body.buffer);
  let offset = 0;
  parts.forEach((part, index) => {
    view.setUint32(offset, part.length, true);
    body.set(part, offset + 4);
    offset += 4 + part.length;
    if (index === 0) {
      view.setUint32(offset, comments.length, true);
      offset += 4;
    }
  });
  return body;
};

const streamInfo = new Uint8Array(34).fill(7);
const picture = Uint8Array.of(9, 9, 9);
const tags: TrackTags = {
  title: 'Low Tide',
  artist: 'Paper Lanterns',
  albumArtist: 'Paper Lanterns',
  album: 'Glass Harbour',
  trackNumber: 1,
  trackCount: 10,
  discNumber: 1,
  discCount: 1,
  date: '2019-05-03',
  musicbrainz: { releaseGroupId: 'rg', recordingId: 'rec', artistIds: ['a1', 'a2'] },
};

describe('tagFlac', () => {
  it('replaces its own comments and keeps the others, the blocks and the audio', () => {
    const file = flac([
      [0, streamInfo],
      [4, comment('reference libFLAC', ['TITLE=old', 'REPLAYGAIN_TRACK_GAIN=-6 dB', 'date=2001'])],
      [1, new Uint8Array(10)],
      [6, picture],
    ]);
    const tagged = tagFlac(file, tags);
    expect(readFlacComments(tagged)).toEqual([
      'REPLAYGAIN_TRACK_GAIN=-6 dB',
      'TITLE=Low Tide',
      'ARTIST=Paper Lanterns',
      'ALBUMARTIST=Paper Lanterns',
      'ALBUM=Glass Harbour',
      'TRACKNUMBER=1',
      'TRACKTOTAL=10',
      'TOTALTRACKS=10',
      'DISCNUMBER=1',
      'DISCTOTAL=1',
      'TOTALDISCS=1',
      'DATE=2019-05-03',
      'MUSICBRAINZ_RELEASEGROUPID=rg',
      'MUSICBRAINZ_TRACKID=rec',
      'MUSICBRAINZ_ARTISTID=a1',
      'MUSICBRAINZ_ARTISTID=a2',
    ]);
    expect(tagged.subarray(4, 8)).toEqual(Uint8Array.of(0, 0, 0, 34));
    expect(tagged.subarray(-5)).toEqual(Uint8Array.of(0xff, 0xf8, 1, 2, 3));
    // The vendor is kept, and tagging twice gives the same file.
    expect(new TextDecoder().decode(tagged).includes('reference libFLAC')).toBe(true);
    expect(tagFlac(tagged, tags)).toEqual(tagged);
  });

  it('adds a comment block to a file without one, in UTF-8', () => {
    const tagged = tagFlac(flac([[0, streamInfo]]), { ...tags, title: 'Ōcean — 海' });
    expect(readFlacComments(tagged)).toContain('TITLE=Ōcean — 海');
    expect(tagged.subarray(-5)).toEqual(Uint8Array.of(0xff, 0xf8, 1, 2, 3));
  });

  it('refuses what is not FLAC', () => {
    expect(() => tagFlac(encoder.encode('ID3 nope'), tags)).toThrow('not a FLAC file');
    expect(() => tagFlac(encoder.encode('fLaC'), tags)).toThrow('runs past the end');
  });
});
