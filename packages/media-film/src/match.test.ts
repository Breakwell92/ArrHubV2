import type { Title } from '@arrhub/contracts';
import { filmReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { matchFilmRelease } from './match.js';
import { filmItem } from './testing/film.js';

const match = (name: string, film: Partial<Title> & Pick<Title, 'title'>) =>
  matchFilmRelease(filmReleaseParser.parse(name), filmItem(film));

const dune = { title: 'Dune', year: 2021 };
const thing = { title: 'The Thing', year: 1982 };
const amelie = {
  title: 'Amélie',
  year: 2001,
  originalTitle: "Le Fabuleux Destin d'Amélie Poulain",
};

describe('matches', () => {
  it.each([
    ['Dune.2021.2160p.WEB-DL.DDP5.1.Atmos.HDR.HEVC-GRP', dune],
    ['Dune (2021) 1080p BluRay x264-GRP', dune],
    ['The.Thing.1982.REMASTERED.1080p.BluRay.x264-GRP', thing],
    ['Blade.Runner.2049.2017.1080p.BluRay.x264-GRP', { title: 'Blade Runner 2049', year: 2017 }],
    ['Wonder.Woman.1984.2020.1080p.WEBRip.x264-GRP', { title: 'Wonder Woman 1984', year: 2020 }],
    ['2012.2009.720p.BluRay.x264-GRP', { title: '2012', year: 2009 }],
    ['1917.2019.1080p.BluRay.x264-GRP', { title: '1917', year: 2019 }],
    [
      '2001.A.Space.Odyssey.1968.2160p.BluRay.x265-GRP',
      { title: '2001: A Space Odyssey', year: 1968 },
    ],
    [
      'The.Lord.of.the.Rings.The.Return.of.the.King.2003.EXTENDED.1080p.BluRay.x264-GRP',
      { title: 'The Lord of the Rings: The Return of the King', year: 2003 },
    ],
    ['Fast.and.Furious.2009.1080p.BluRay.x264-GRP', { title: 'Fast & Furious', year: 2009 }],
    ["Le.Fabuleux.Destin.d'Amelie.Poulain.2001.1080p.BluRay.x264-GRP", amelie],
    ['Amelie.2001.FRENCH.1080p.BluRay.x264-GRP', amelie],
    [
      'Crouching.Tiger.Hidden.Dragon.2000.1080p.BluRay.x264-GRP',
      {
        title: 'Wo hu cang long',
        year: 2000,
        alternativeTitles: ['Crouching Tiger, Hidden Dragon'],
      },
    ],
    // A year out, as releases dated by a festival showing or a later release are.
    ['Parasite.2020.1080p.BluRay.x264-GRP', { title: 'Parasite', year: 2019 }],
    ['Parasite.2018.1080p.BluRay.x264-GRP', { title: 'Parasite', year: 2019 }],
    // Radarr takes a name without a year.
    ['Heat.1080p.BluRay.x264-GRP', { title: 'Heat', year: 1995 }],
  ])('%s', (name, film) => {
    expect(match(name, film)).toEqual({ matches: true, episodes: [] });
  });
});

describe('rejects', () => {
  it.each([
    ['Dune.1984.1080p.BluRay.x264-GRP', dune, 'a different year: 1984'],
    ['The.Thing.2011.1080p.BluRay.x264-GRP', thing, 'a different year: 2011'],
    [
      'Suspiria.1977.1080p.BluRay.x264-GRP',
      { title: 'Suspiria', year: 2018 },
      'a different year: 1977',
    ],
    [
      'Total.Recall.2012.1080p.BluRay.x264-GRP',
      { title: 'Total Recall', year: 1990 },
      'a different year: 2012',
    ],
    [
      'Parasite.2021.1080p.BluRay.x264-GRP',
      { title: 'Parasite', year: 2019 },
      'a different year: 2021',
    ],
    ['Dune.Part.Two.2024.1080p.WEB-DL.x264-GRP', dune, 'a different title: Dune Part Two'],
    [
      'Blade.Runner.1982.1080p.BluRay.x264-GRP',
      { title: 'Blade Runner 2049', year: 2017 },
      'a different title: Blade Runner',
    ],
    [
      'Wonder.Woman.2017.1080p.BluRay.x264-GRP',
      { title: 'Wonder Woman 1984', year: 2020 },
      'a different title: Wonder Woman',
    ],
  ])('%s', (name, film, reason) => {
    expect(match(name, film)).toEqual({ matches: false, reason });
  });

  it('a name it cannot read', () => {
    expect(match('---', dune)).toEqual({ matches: false, reason: 'no title in the release name' });
  });
});
