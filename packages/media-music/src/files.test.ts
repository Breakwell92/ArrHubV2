import type { FileEntry } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { selectMusicFiles } from './files.js';
import { albumItem } from './testing/music.js';

const files = (...paths: (string | [string, number])[]): FileEntry[] =>
  paths.map((path) =>
    typeof path === 'string' ? { path, sizeBytes: 1000 } : { path: path[0], sizeBytes: path[1] },
  );

const picked = (...args: Parameters<typeof selectMusicFiles>) =>
  selectMusicFiles(...args).map(({ file, episodes }) => [
    file.path,
    episodes.map(({ episodeNumber }) => episodeNumber),
  ]);

const single = albumItem(
  { title: 'Glass Harbour', year: 2019 },
  [['Low Tide', 'Lanterns', 'Harbour Lights']],
  'Paper Lanterns',
);
const double = albumItem(
  { title: 'Long Way Home', year: 2020 },
  [
    ['Morning', 'Road'],
    ['Evening', 'Home'],
  ],
  'Paper Lanterns',
);

describe('selectMusicFiles', () => {
  it('maps numbered audio files to tracks and leaves the rest out', () => {
    expect(
      picked(
        files(
          'Paper Lanterns - Glass Harbour (2019)/01 - Low Tide.flac',
          'Paper Lanterns - Glass Harbour (2019)/02 - Lanterns.flac',
          'Paper Lanterns - Glass Harbour (2019)/03. Harbour Lights.flac',
          'Paper Lanterns - Glass Harbour (2019)/cover.jpg',
          'Paper Lanterns - Glass Harbour (2019)/album.cue',
          'Paper Lanterns - Glass Harbour (2019)/._01 - Low Tide.flac',
        ),
        single.item,
        single.facts,
      ),
    ).toEqual([
      ['Paper Lanterns - Glass Harbour (2019)/01 - Low Tide.flac', [1]],
      ['Paper Lanterns - Glass Harbour (2019)/02 - Lanterns.flac', [2]],
      ['Paper Lanterns - Glass Harbour (2019)/03. Harbour Lights.flac', [3]],
    ]);
  });

  it('reads the disc from a folder or the name', () => {
    expect(
      picked(
        files(
          'Album/CD1/01 Morning.mp3',
          'Album/CD1/02 Road.mp3',
          'Album/CD2/01 Evening.mp3',
          'Album/CD2/02 Home.mp3',
        ),
        double.item,
        double.facts,
      ),
    ).toEqual([
      ['Album/CD1/01 Morning.mp3', [1]],
      ['Album/CD1/02 Road.mp3', [2]],
      ['Album/CD2/01 Evening.mp3', [3]],
      ['Album/CD2/02 Home.mp3', [4]],
    ]);
    expect(
      picked(
        files('1-01 Morning.flac', '1-02 Road.flac', '2-01 Evening.flac', '2-02 Home.flac'),
        double.item,
        double.facts,
      ),
    ).toEqual([
      ['1-01 Morning.flac', [1]],
      ['1-02 Road.flac', [2]],
      ['2-01 Evening.flac', [3]],
      ['2-02 Home.flac', [4]],
    ]);
  });

  it('places numbers that run on across the discs', () => {
    expect(
      picked(
        files('01 Morning.flac', '02 Road.flac', '03 Evening.flac', '04 Home.flac'),
        double.item,
        double.facts,
      ),
    ).toEqual([
      ['01 Morning.flac', [1]],
      ['02 Road.flac', [2]],
      ['03 Evening.flac', [3]],
      ['04 Home.flac', [4]],
    ]);
  });

  it('places files by title when they have no number', () => {
    expect(
      picked(
        files('Paper Lanterns - Lanterns.mp3', 'Low Tide.mp3', 'Hidden Bonus.mp3'),
        single.item,
        single.facts,
      ),
    ).toEqual([
      ['Hidden Bonus.mp3', []],
      ['Low Tide.mp3', [1]],
      ['Paper Lanterns - Lanterns.mp3', [2]],
    ]);
  });

  it('keeps the larger of two files of one track', () => {
    expect(
      picked(
        files(['01 - Low Tide.mp3', 9000], ['01 - Low Tide.flac', 30_000]),
        single.item,
        single.facts,
      ),
    ).toEqual([['01 - Low Tide.flac', [1]]]);
  });

  it("takes the album's folder from a discography", () => {
    expect(
      picked(
        files(
          'Paper Lanterns - Discography/2016 - First Light/01 - Low Tide.flac',
          'Paper Lanterns - Discography/2019 - Glass Harbour/01 - Low Tide.flac',
          'Paper Lanterns - Discography/2019 - Glass Harbour/02 - Lanterns.flac',
          'Paper Lanterns - Discography/2023 - Glass Harbour Live/01 - Low Tide.flac',
        ),
        single.item,
        single.facts,
      ),
    ).toEqual([
      ['Paper Lanterns - Discography/2019 - Glass Harbour/01 - Low Tide.flac', [1]],
      ['Paper Lanterns - Discography/2019 - Glass Harbour/02 - Lanterns.flac', [2]],
    ]);
    expect(
      picked(
        files('Discography/Other/01 - A.flac', 'Discography/More/01 - B.flac'),
        single.item,
        single.facts,
      ),
    ).toEqual([]);
  });
});
