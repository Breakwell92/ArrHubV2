import { describe, expect, it } from 'vitest';
import { selectEpisodeFiles } from './files.js';
import { episode, seriesItem } from './testing/series.js';

const item = seriesItem({ title: 'Show' }, [episode(1, 1), episode(1, 2), episode(1, 3)]);
const pick = (files: [string, number][]) =>
  selectEpisodeFiles(
    files.map(([path, sizeBytes]) => ({ path, sizeBytes })),
    item,
  ).map(({ file, episodes }) => [file.path, episodes.map((e) => e.episodeNumber)]);

describe('selectEpisodeFiles', () => {
  it('keeps each episode of a season pack, without samples, extras or other files', () => {
    expect(
      pick([
        ['Show.S01/Show.S01E01.mkv', 900],
        ['Show.S01/Show.S01E02E03.mkv', 1800],
        ['Show.S01/Show.S01E01.sample.mkv', 10],
        ['Show.S01/Sample/Show.S01E02.mkv', 10],
        ['Show.S01/Show.S01E01.nfo', 1],
        ['Show.S01/Extras/Show.S01E03.mkv', 50],
      ]),
    ).toEqual([
      ['Show.S01/Show.S01E01.mkv', [1]],
      ['Show.S01/Show.S01E02E03.mkv', [2, 3]],
    ]);
  });

  it("uses the folder's name when the file's says nothing", () => {
    expect(pick([['Show.S01E02.720p.HDTV-GRP/abc123.mkv', 500]])).toEqual([
      ['Show.S01E02.720p.HDTV-GRP/abc123.mkv', [2]],
    ]);
    // A season pack's folder can't say which episode it is.
    expect(pick([['Show.S01.720p.HDTV-GRP/abc123.mkv', 500]])).toEqual([]);
  });

  it('keeps the larger of two files for the same episode, and skips unknown ones', () => {
    expect(
      pick([
        ['a/Show.S01E01.720p.mkv', 500],
        ['b/Show.S01E01.1080p.mkv', 900],
        ['c/Show.S01E09.mkv', 900],
        ['d/Show.S01.mkv', 900],
      ]),
    ).toEqual([['b/Show.S01E01.1080p.mkv', [1]]]);
  });
});
