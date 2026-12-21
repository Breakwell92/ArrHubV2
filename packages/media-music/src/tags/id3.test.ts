import { describe, expect, it } from 'vitest';
import { readId3, tagMp3 } from './id3.js';
import type { TrackTags } from './tags.js';

const encoder = new TextEncoder();
const audio = Uint8Array.of(0xff, 0xfb, 0x90, 0x64, 1, 2, 3);

const concat = (parts: Uint8Array[]) => {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

/** A made-up ID3v2.3 tag: frames with plain sizes, then padding, then the audio. */
const v23 = (frames: [string, Uint8Array, number?][]) => {
  const bodies = frames.map(([id, body, flags = 0]) =>
    concat([
      encoder.encode(id),
      Uint8Array.of(0, 0, body.length >> 8, body.length & 0xff, 0, flags),
      body,
    ]),
  );
  const size = bodies.reduce((total, body) => total + body.length, 0) + 20;
  return concat([
    Uint8Array.of(0x49, 0x44, 0x33, 3, 0, 0, 0, 0, size >> 7, size & 0x7f),
    ...bodies,
    new Uint8Array(20),
    audio,
  ]);
};
const latin = (text: string) => concat([Uint8Array.of(0), encoder.encode(text)]);

const tags: TrackTags = {
  title: 'Low Tide',
  artist: 'Paper Lanterns',
  albumArtist: 'Paper Lanterns',
  album: 'Glass Harbour',
  trackNumber: 1,
  trackCount: 10,
  discNumber: 1,
  date: '2019',
  musicbrainz: { releaseId: 'rel', recordingId: 'rec', artistIds: ['a1', 'a2'] },
};

describe('tagMp3', () => {
  it('writes an ID3v2.4 tag before the audio of a file without one', () => {
    const tagged = tagMp3(audio, tags);
    expect(tagged.subarray(0, 5)).toEqual(Uint8Array.of(0x49, 0x44, 0x33, 4, 0));
    expect(tagged.subarray(-audio.length)).toEqual(audio);
    expect(readId3(tagged)).toEqual([
      { id: 'TIT2', text: 'Low Tide' },
      { id: 'TPE1', text: 'Paper Lanterns' },
      { id: 'TPE2', text: 'Paper Lanterns' },
      { id: 'TALB', text: 'Glass Harbour' },
      { id: 'TRCK', text: '1/10' },
      { id: 'TPOS', text: '1' },
      { id: 'TDRC', text: '2019' },
      { id: 'TXXX', text: 'MusicBrainz Album Id\0rel' },
      { id: 'TXXX', text: 'MusicBrainz Artist Id\0a1\0a2' },
      { id: 'UFID' },
    ]);
  });

  it("keeps a 2.3 tag's other frames and drops the ones it replaces", () => {
    const file = v23([
      ['TIT2', latin('Old Title')],
      ['TYER', latin('2001')],
      ['COMM', concat([Uint8Array.of(0), encoder.encode('eng\0kept')])],
      ['TXXX', latin('MusicBrainz Album Id\0old')],
      ['TXXX', latin('REPLAYGAIN_TRACK_GAIN\0-6 dB')],
      ['UFID', encoder.encode('http://musicbrainz.org\0old')],
      ['APIC', Uint8Array.of(1, 2, 3), 0x80],
    ]);
    const tagged = tagMp3(file, tags);
    const ids = readId3(tagged).map(({ id }) => id);
    expect(ids).toEqual([
      'COMM',
      'TXXX',
      'TIT2',
      'TPE1',
      'TPE2',
      'TALB',
      'TRCK',
      'TPOS',
      'TDRC',
      'TXXX',
      'TXXX',
      'UFID',
    ]);
    expect(new TextDecoder('latin1').decode(tagged).includes('REPLAYGAIN_TRACK_GAIN')).toBe(true);
    expect(tagged.subarray(-audio.length)).toEqual(audio);
    expect(tagMp3(tagged, tags)).toEqual(tagged);
  });
});
