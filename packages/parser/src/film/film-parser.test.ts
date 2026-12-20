// Some names are from ParserFixture.cs, QualityParserFixture.cs and EditionParserFixture.cs in Radarr
// (src/NzbDrone.Core.Test/ParserTests). Copyright the Radarr contributors, GPL-3.0.
import { expect, it } from 'vitest';
import { filmReleaseParser } from './film-parser.js';

const parse = (name: string) => filmReleaseParser.parse(name);

it('reads every part of a name', () => {
  const name = 'Blade.Runner.1982.Final.Cut.REPACK.German.DL.2160p.UHD.BluRay.x265-GRP.mkv';
  expect(parse(name)).toEqual({
    rawTitle: name,
    title: 'Blade Runner',
    alternativeTitles: [],
    year: 1982,
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    quality: 'Bluray-2160p',
    resolution: 2160,
    source: 'BluRay',
    codec: 'hevc',
    releaseGroup: 'GRP',
    edition: 'Final Cut',
    audioLanguages: ['de'],
    subtitleLanguages: [],
    languageTokens: ['German', 'DL'],
    proper: false,
    repack: true,
  });
});

it.each([
  ['2012.2009.720p.BluRay.x264-GRP', '2012', 2009],
  ['2012.1080p.BluRay.x264-GRP', '2012', undefined],
  ['2001.A.Space.Odyssey.1968.2160p.BluRay.x265-GRP', '2001 A Space Odyssey', 1968],
  ['Blade Runner 2049 (2017) 1080p BluRay x264-GRP', 'Blade Runner 2049', 2017],
  ['Charlottes.Web.2006.1080p.BluRay.x264', 'Charlottes Web', 2006],
  ['Uncut.Gems.2019.1080p.NF.WEBRip.x264-GRP', 'Uncut Gems', 2019],
  ['The.Italian.Job.2003.ITALIAN.1080p.BluRay.x264-GRP', 'The Italian Job', 2003],
  ['E.T.the.Extra-Terrestrial.1982.1080p.BluRay', 'E.T. the Extra-Terrestrial', 1982],
  ['Dr.Strangelove.1964.1080p.BluRay', 'Dr. Strangelove', 1964],
  ['Face/Off (1997) 1080p BluRay', 'Face/Off', 1997],
  ['Pulp Fiction', 'Pulp Fiction', undefined],
  ['X.2022.1080p.WEB.H264-GRP', 'X', 2022],
])('finds the title and year of %s', (name, title, year) => {
  expect(parse(name)).toMatchObject({ title, alternativeTitles: [] });
  expect(parse(name).year).toBe(year);
});

it.each([
  ['Skjegg.AKA.Rox.Beard.1965.DVDRip.XviD-KG', ['Skjegg', 'Rox Beard']],
  ['Mon.cousin.a.k.a.My.Cousin.2020.1080p', ['Mon cousin', 'My Cousin']],
  ['Кон-Тики / Kon-Tiki (2012) BDRip 1080p', ['Кон-Тики', 'Kon-Tiki']],
  ['AKA.2002.DVDRip.x264-GRP', ['AKA']],
])('finds each title of %s', (name, titles) => {
  const { title, alternativeTitles } = parse(name);
  expect([title, ...alternativeTitles]).toEqual(titles);
});

it.each([
  ['Extended.Play.2009.DVDRip.XviD-GRP', undefined],
  ['Movie.EXTENDED.2011.BDRip.x264', 'EXTENDED'],
  ['Movie.1979.Directors.Cut.PROPER.720p.BluRay', 'Directors Cut'],
  ['Movie.The.Final.Chapter.2016.1080p', undefined],
])('finds the edition of %s', (name, edition) => {
  expect(parse(name).edition).toBe(edition);
});

it('does not take a bitrate for the release group', () => {
  expect(parse('Leo (2023) Tamil WEB-DL - 1080p - AVC - (DD+5.1 - 640Kbps).mkv').releaseGroup).toBe(
    undefined,
  );
});
