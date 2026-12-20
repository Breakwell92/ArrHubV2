// Some names are from QualityParserFixture.cs in Radarr and Sonarr
// (src/NzbDrone.Core.Test/ParserTests). Copyright the Radarr and Sonarr contributors, GPL-3.0.
import { expect, it } from 'vitest';
import { parseQuality } from './quality.js';

it.each([
  ['1080p.WEB.H264', 'WEBDL-1080p', 'WEB-DL', 'h264'],
  ['2160p.WEB-DLRip.HEVC', 'WEBRip-2160p', 'WEBRip', 'hevc'],
  ['BRRip.XviD', 'Bluray-480p', 'BluRay', 'xvid'],
  ['1080p.BluRay.REMUX.VC-1', 'Remux-1080p', 'Remux', 'vc1'],
  ['720p.BluRay.REMUX.AVC', 'Bluray-720p', 'BluRay', 'h264'],
  ['COMPLETE.BLURAY', 'BR-DISK', 'BluRay', undefined],
  ['1080p.HDTS.x264', 'TELESYNC', 'TELESYNC', 'h264'],
  ['DVDSCR.x264', 'DVDSCR', 'DVD', 'h264'],
  ['DVD.R5', 'REGIONAL', 'DVD', undefined],
  ['HDTC.720p', 'TELECINE', 'TELECINE', undefined],
  ['WORKPRINT', 'WORKPRINT', 'WORKPRINT', undefined],
  ['720p.AV1', 'HDTV-720p', undefined, 'av1'],
  ['DTS.x264', undefined, undefined, 'h264'],
])('reads %s', (text, quality, source, codec) => {
  const parsed = parseQuality(text, 'film');
  expect([parsed.quality, parsed.source, parsed.codec]).toEqual([quality, source, codec]);
});

it('tells a proper from a repack', () => {
  expect(parseQuality('PROPER.720p', 'film')).toMatchObject({ proper: true, repack: false });
  expect(parseQuality('RERIP2.720p', 'film')).toMatchObject({ proper: false, repack: true });
});
