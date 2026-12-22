import type { Episode, MediaFile, MusicTrack } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { albumLength, discsOf, isPlayable, queueOf } from './tracks';

const episode = (number: number, title?: string) =>
  ({
    id: `e${String(number)}`,
    episodeNumber: number,
    seasonNumber: 1,
    monitored: number !== 3,
    ...(title && { title }),
  }) as unknown as Episode;
const track = (number: number, disc: number, place: number, more: object = {}) =>
  ({
    episodeId: `e${String(number)}`,
    discNumber: disc,
    trackNumber: place,
    lengthSeconds: 200,
    ...more,
  }) as unknown as MusicTrack;
const file = (...numbers: number[]) =>
  ({ episodeIds: numbers.map((number) => `e${String(number)}`) }) as unknown as MediaFile;

describe('discsOf', () => {
  it('puts tracks on their discs in order, with what is downloaded and wanted', () => {
    const discs = discsOf(
      [episode(3, 'Three'), episode(1, 'One'), episode(2, 'Two')],
      [file(1, 3)],
      [track(1, 1, 1), track(2, 1, 2, { artistCredit: 'Guest' }), track(3, 2, 1, { number: 'B1' })],
    );
    expect(discs.map(({ number }) => number)).toEqual([1, 2]);
    expect(discs[0]?.tracks.map(({ name, number }) => `${number} ${name}`)).toEqual([
      '1 One',
      '2 Two',
    ]);
    expect(discs[0]?.tracks[1]?.credit).toBe('Guest');
    expect(discs[1]?.tracks[0]).toMatchObject({
      number: 'B1',
      downloaded: true,
      monitored: false,
    });
    expect(albumLength(discs)).toBe(600);
  });

  it('makes one disc of the episodes when the album has no details', () => {
    const discs = discsOf([episode(1), episode(2, 'Two')], [], []);
    expect(discs).toHaveLength(1);
    expect(discs[0]?.tracks.map(({ name }) => name)).toEqual(['Track 1', 'Two']);
    expect(albumLength(discs)).toBeUndefined();
  });
});

describe('queueOf', () => {
  it('has the tracks a browser can play, and a file of several tracks once', () => {
    const files = [
      { id: 'f1', path: '/m/1.flac', episodeIds: ['e1', 'e2'] },
      { id: 'f3', path: '/m/3.ape', episodeIds: ['e3'] },
      { id: 'f4', path: '/m/4.mp3', episodeIds: ['e4'] },
    ] as unknown as MediaFile[];
    const discs = discsOf(
      [episode(1, 'One'), episode(2, 'Two'), episode(3, 'Three'), episode(4, 'Four'), episode(5)],
      files,
      [track(4, 1, 4, { artistCredit: 'Guest' })],
    );
    expect(queueOf(discs, 'Band')).toEqual([
      { fileId: 'f1', name: 'One', artist: 'Band', lengthSeconds: undefined },
      { fileId: 'f4', name: 'Four', artist: 'Guest', lengthSeconds: 200 },
    ]);
    expect(isPlayable({ path: '/m/a.WMA' })).toBe(false);
  });
});
