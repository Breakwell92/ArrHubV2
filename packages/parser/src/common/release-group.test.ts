// Some names are from ReleaseGroupParserFixture.cs in Radarr and Sonarr
// (src/NzbDrone.Core.Test/ParserTests). Copyright the Radarr and Sonarr contributors, GPL-3.0.
import { expect, it } from 'vitest';
import { parseReleaseGroup } from './release-group.js';

it.each([
  ['1080p.WEB-DL.H.264-NTb', 'NTb'],
  ['720p.WEBRip.x264-NTb-postbot', 'NTb'],
  ['1080p.BluRay.x264-ACC-ROLLED', 'ACC-ROLLED'],
  ['720p.WEBRip.x264-SKGTV.English', 'SKGTV'],
  ['(1080p BluRay x265 10bit Tigole) [QxR]', 'QxR'],
  ['1080p BluRay x264 - YIFY', 'YIFY'],
  ['DVDRip-AVC от DoMiNo & селезень | Studio', 'DoMiNo & селезень'],
  ['1080p.WEB-DL', undefined],
  ['1080p.BluRay.DTS-HD', undefined],
  ['(BDrip 1080p ENG-ITA)', undefined],
  ['- Semi-Final', undefined],
])('finds the group in %s', (text, group) => {
  expect(parseReleaseGroup(text, text)).toBe(group);
});

it('takes a group from the start of the name', () => {
  expect(parseReleaseGroup('[Grp] Show - S01E01 [1080p]', ' [1080p]')).toBe('Grp');
  expect(parseReleaseGroup('[1080p] Show - S01E01', '')).toBeUndefined();
});

it('takes a last word without a dash only when asked', () => {
  expect(parseReleaseGroup('', '1080p WEB-DL x265 5.1 BONE')).toBeUndefined();
  expect(parseReleaseGroup('', '1080p WEB-DL x265 5.1 BONE', { bareWord: true })).toBe('BONE');
  expect(parseReleaseGroup('', '1080p WEB-DL x265 AAC', { bareWord: true })).toBeUndefined();
});
