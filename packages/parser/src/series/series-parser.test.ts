// Some names are from the parser tests in Sonarr (src/NzbDrone.Core.Test/ParserTests).
// Copyright the Sonarr contributors, GPL-3.0.
import { expect, it } from 'vitest';
import { seriesReleaseParser } from './series-parser.js';

const parse = (name: string) => seriesReleaseParser.parse(name);

it.each([
  ['Show.S01E05.1080p.WEB.H264-GRP', 1, [5]],
  ['Show.S01E05E06.720p', 1, [5, 6]],
  ['Show.S01E05-E07.720p', 1, [5, 6, 7]],
  ['Show.S01E05-07.720p', 1, [5, 6, 7]],
  ['Show - S01E05 - S01E06 - Title', 1, [5, 6]],
  ['Show 1x05-1x06', 1, [5, 6]],
  ['Show [02x01-08 из 10] (2026) WEB-DL 1080p', 2, [1, 2, 3, 4, 5, 6, 7, 8]],
  ['Show.2016.E04.720p', 1, [4]],
  ['Show.Part.Two.1080p', 1, [2]],
  ['Show.103.hdtv-lol', 1, [3]],
  // Close to a range, but one episode.
  ['Show.S01E02-1080p', 1, [2]],
  ['Show.S01E02-10bit.x265', 1, [2]],
  ['Show.S01E02-3_Acts', 1, [2, 3]],
  ['Show.S12E13-3_Acts', 12, [13]],
  ['Show.S01E05-2019.1080p', 1, [5]],
  ['Show.S01E10.10.Years.1080p', 1, [10]],
  ['Show - S02E21 - 18-5-4', 2, [21]],
  ['Show.S01E05-04.720p', 1, [5]],
])('finds the episodes of %s', (name, season, episodes) => {
  expect(parse(name)).toMatchObject({
    title: 'Show',
    seasons: [season],
    episodes,
    complete: false,
  });
});

it.each([
  ['Show.S01.1080p.WEB-DL', [1], true],
  ['Show.S01-S03.COMPLETE.1080p.BluRay', [1, 2, 3], true],
  ['Show Season 1-3 Complete', [1, 2, 3], true],
  ['Show S01 S03 S04', [1, 3, 4], true],
  ['Show.S2014.720p', [2014], true],
  ['Show / S2E1-16 of 16 [2022, WEB-DL]', [2], true],
  ['Show.S01.1080p.BluRay.10bit', [1], true],
  ['Show S01 5.1 1080p', [1], true],
  ['Show.S02.Part.1.1080p', [2], false],
  ['Show.S03.EXTRAS.DVDRip', [3], false],
  ['Show.S03.Specials.DVDRip', [3], false],
])('finds the seasons of %s', (name, seasons, complete) => {
  expect(parse(name)).toMatchObject({ title: 'Show', seasons, episodes: [], complete });
});

it.each([
  ['Show.2024.03.14.Guest.1080p.WEB.h264-GRP', '2024-03-14'],
  ['Show 23rd Feb 2024', '2024-02-23'],
  ['Show.30.04.2024.720p', '2024-04-30'],
  // It could be 5 April or 4 May.
  ['Show.04.05.2024.720p', undefined],
  ['Show.2023.02.30.720p', undefined],
])('finds the air date of %s', (name, airDate) => {
  expect(parse(name).airDate).toBe(airDate);
});

it.each([
  ['9-1-1.S03E01.1080p.WEB', '9-1-1', undefined],
  ['1923.S01E03.1080p.WEB', '1923', undefined],
  ['The.4400.S01E02.DVDRip', 'The 4400', undefined],
  ['Beverly.Hills.90210.S01E01.DVDRip', 'Beverly Hills 90210', undefined],
  ['Doctor.Who.2005.S12E01.1080p.WEB', 'Doctor Who', 2005],
  ['Blade Runner 2099 S01E01 1080p WEB', 'Blade Runner 2099', undefined],
  ['Agents.of.S.H.I.E.L.D.S02E05.720p', 'Agents of S.H.I.E.L.D.', undefined],
])('finds the title and year of %s', (name, title, year) => {
  expect(parse(name).title).toBe(title);
  expect(parse(name).year).toBe(year);
});

it('reads an edition from a season, but not from an episode title', () => {
  expect(parse('Show.S01.Uncut.1080p.WEB').edition).toBe('Uncut');
  expect(parse('Show.S01E01.Uncut.1080p.WEB').edition).toBeUndefined();
  expect(parse('Show.S01E01.1080p.UNCUT.BluRay').edition).toBe('UNCUT');
});

it('does not take COMPLETE for a whole disc', () => {
  expect(parse('Show.S01.COMPLETE.1080p.BluRay-GRP').quality).toBe('Bluray-1080p');
});
