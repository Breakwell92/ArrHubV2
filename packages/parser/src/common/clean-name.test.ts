// Some names are from HashedReleaseFixture.cs and CrapParserFixture.cs in Radarr and Sonarr
// (src/NzbDrone.Core.Test/ParserTests). Copyright the Radarr and Sonarr contributors, GPL-3.0.
import { expect, it } from 'vitest';
import { cleanName } from './clean-name.js';

it.each([
  ['www.Torrenting.com - Show.S01E01.720p.mkv', 'Show.S01E01.720p'],
  ['[ www.Torrenting.com ] - Show.S01E01', 'Show.S01E01'],
  ['Show.S01E01.x264-GRP[rartv]', 'Show.S01E01.x264-GRP'],
  ['Show.S01E01.x264-GRP[eztv.re].mkv', 'Show.S01E01.x264-GRP'],
  ['Movie (2020) [5.1] [YTS.MX]', 'Movie (2020) [5.1] [YTS.MX]'],
  ['PRG-462x.p027.10E10S.wohS', 'Show.S01E01.720p.x264-GRP'],
  ['Supercalifragilisticexpialidocious.2020', 'Supercalifragilisticexpialidocious.2020'],
])('cleans %s', (name, cleaned) => {
  expect(cleanName(name)).toBe(cleaned);
});

it.each(['', '...', 'b00bs', '9bc3bd3fb8fe4b5c9e2fe6fd35ae1ba5.mkv'])(
  'finds nothing in %j',
  (name) => {
    expect(cleanName(name)).toBeUndefined();
  },
);
