import type { NamingRequest, ParsedRelease, Title } from '@arrhub/contracts';
import { filmReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { buildFilmPath, cleanTitle, titleThe } from './naming.js';
import { filmItem } from './testing/film.js';

const request = (
  film: Partial<Title> & Pick<Title, 'title'>,
  releaseName = 'Some.Film.1999.1080p.BluRay.x264-GRP',
  file = 'Some.Film.1999.1080p.BluRay.x264-GRP/some.film.mkv',
  release: Partial<ParsedRelease> = {},
): NamingRequest => ({
  item: filmItem(film),
  release: { ...filmReleaseParser.parse(releaseName), ...release },
  file: { path: file, sizeBytes: 1 },
  episodes: [],
});

const matrix = { title: 'The Matrix', year: 1999, externalIds: { tmdb: '603', imdb: 'tt0133093' } };

describe("Radarr's default format", () => {
  it.each([
    [matrix, 'The Matrix (1999)/The Matrix (1999) Bluray-1080p.mkv'],
    [
      { title: 'Star Wars: Episode IV - A New Hope', year: 1977 },
      'Star Wars - Episode IV - A New Hope (1977)/Star Wars - Episode IV - A New Hope (1977) Bluray-1080p.mkv',
    ],
    [{ title: 'Face/Off', year: 1997 }, 'Face+Off (1997)/Face+Off (1997) Bluray-1080p.mkv'],
    [
      { title: 'What If...?', year: 2021 }, // Radarr folds repeated dots too.
      'What If.! (2021)/What If.! (2021) Bluray-1080p.mkv',
    ],
    [
      { title: 'Mission: Impossible', year: 1996 },
      'Mission - Impossible (1996)/Mission - Impossible (1996) Bluray-1080p.mkv',
    ],
    [
      { title: 'Who Am I? "Kein System"', year: 2014 },
      'Who Am I! Kein System (2014)/Who Am I! Kein System (2014) Bluray-1080p.mkv',
    ],
    [
      { title: '*batteries not included', year: 1987 },
      '-batteries not included (1987)/-batteries not included (1987) Bluray-1080p.mkv',
    ],
  ])('names %o', (film, path) => {
    expect(buildFilmPath(request(film))).toBe(path);
  });

  it('marks a proper or repack and keeps the extension in lower case', () => {
    const path = buildFilmPath(
      request(matrix, 'The.Matrix.1999.PROPER.720p.BluRay.x264-GRP', 'the.matrix.MKV'),
    );
    expect(path).toBe('The Matrix (1999)/The Matrix (1999) Bluray-720p Proper.mkv');
  });

  it('leaves out what is unknown', () => {
    const path = buildFilmPath(request({ title: 'Untitled' }, 'whatever', 'a/b.mp4'));
    expect(path).toBe('Untitled ()/Untitled ().mp4');
  });
});

describe('tokens', () => {
  const name = (file: string, folder = '{Movie Title}') =>
    buildFilmPath(
      request(matrix, 'The.Matrix.1999.10th.Anniversary.Edition.REPACK.2160p.UHD.BluRay.x265-GRP'),
      { folder, file },
    );

  it.each([
    [
      '{Movie CleanTitle} {Release Year} {imdb-{ImdbId}} {edition-{Edition Tags}}',
      'The Matrix 1999 {imdb-tt0133093} {edition-10th Anniversary Edition}',
    ],
    [
      '{Movie.Title}.{Release.Year}.{Quality.Title}-{Release Group}',
      'The.Matrix.1999.Bluray-2160p-GRP',
    ],
    ['{movie title} {RELEASE YEAR} [{TmdbId}]', 'the matrix 1999 [603]'],
    ['{Movie TitleThe} ({Release Year})', 'Matrix, The (1999)'],
    ['{Movie TitleFirstCharacter}/{Movie Title}', 'M/The Matrix'],
    ['{Movie Title:6} ({Release Year})', 'The... (1999)'],
    [
      '{Original Title}',
      'The.Matrix.1999.10th.Anniversary.Edition.REPACK.2160p.UHD.BluRay.x265-GRP',
    ],
    ['{Original Filename}', 'some.film'],
    ['{Movie Title} {Unknown Token} - ', 'The Matrix'],
  ])('%s', (format, expected) => {
    expect(name(format)).toBe(`The Matrix/${expected}.mkv`);
  });

  it('uses ArrHub for a missing release group only when the token stands alone', () => {
    const path = buildFilmPath(request(matrix, 'The Matrix 1999', 'x.mkv'), {
      folder: '{Movie Title}',
      file: '{Release Group} {Movie Title}{-Release Group}',
    });
    expect(path).toBe('The Matrix/ArrHub The Matrix.mkv');
  });

  it('cleans titles as Radarr does', () => {
    expect(cleanTitle("Schindler's List & Co: Part 2/3")).toBe('Schindlers List and Co Part 2 3');
    expect(cleanTitle('Amélie (2001)')).toBe('Amelie 2001');
    expect(titleThe('A Bug’s Life')).toBe('Bug’s Life, A');
  });
});

describe('names safe on Windows and Linux', () => {
  it('avoids device names, control characters and trailing dots', () => {
    expect(
      buildFilmPath(request({ title: 'Con', year: 2020 }), {
        folder: '{Movie Title}',
        file: '{Movie Title}',
      }),
    ).toBe('Con_/Con_.mkv');
    expect(
      buildFilmPath(request({ title: 'Nul. Tab\tthis...' }), {
        folder: '{Movie Title}',
        file: '{Movie Title}',
      }),
    ).toBe('Nul_. Tabthis/Nul_. Tabthis.mkv');
  });

  it('keeps every part within 255 bytes', () => {
    const title = 'Ü'.repeat(300);
    const [folder = '', file = ''] = buildFilmPath(request({ title, year: 2000 })).split('/');
    expect(new TextEncoder().encode(folder).length).toBeLessThanOrEqual(255);
    expect(new TextEncoder().encode(file).length).toBeLessThanOrEqual(255);
    expect(file.endsWith('.mkv')).toBe(true);
  });

  it('never gives an empty name', () => {
    expect(
      buildFilmPath(request({ title: '...' }), {
        folder: '{Release Year}',
        file: '{Release Year}',
      }),
    ).toBe('Film/Film.mkv');
  });
});
