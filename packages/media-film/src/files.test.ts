import { expect, it } from 'vitest';
import { selectFilmFiles } from './files.js';

const gb = 1024 ** 3;

it('keeps the largest video, without samples and extras', () => {
  const film = { path: 'Heat.1995.1080p.BluRay.x264-GRP/heat.1995.1080p.mkv', sizeBytes: 9 * gb };
  const files = [
    film,
    { path: 'Heat.1995.1080p.BluRay.x264-GRP/heat.1995.1080p.sample.mkv', sizeBytes: 60e6 },
    { path: 'Heat.1995.1080p.BluRay.x264-GRP/Sample/heat-sample.mkv', sizeBytes: 50e6 },
    { path: 'Heat.1995.1080p.BluRay.x264-GRP/Featurettes/Making Of.mkv', sizeBytes: 12 * gb },
    { path: 'Heat.1995.1080p.BluRay.x264-GRP/Heat-trailer.mp4', sizeBytes: 11 * gb },
    { path: 'Heat.1995.1080p.BluRay.x264-GRP/heat.1995.1080p.nfo', sizeBytes: 2000 },
    { path: 'Heat.1995.1080p.BluRay.x264-GRP/Subs/English.srt', sizeBytes: 90_000 },
  ];
  expect(selectFilmFiles(files)).toEqual([{ file: film, episodes: [] }]);
});

it('keeps a single file, and finds nothing without a video', () => {
  const film = { path: 'Sampler.2020.720p.WEB.mp4', sizeBytes: gb };
  expect(selectFilmFiles([film])).toEqual([{ file: film, episodes: [] }]);
  expect(selectFilmFiles([{ path: 'readme.txt', sizeBytes: 10 }])).toEqual([]);
});
