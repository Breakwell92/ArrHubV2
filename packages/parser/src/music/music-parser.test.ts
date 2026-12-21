import { ParsedReleaseSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { musicReleaseParser } from './music-parser.js';

// Made-up and generic names, in the shapes trackers and the scene use.
const parse = (name: string) => musicReleaseParser.parse(name);

it('reads every part of a tracker name', () => {
  const name = 'Radiohead - OK Computer (Remastered 2011) (1997) [FLAC 24-96] [GRP]';
  const parsed = parse(name);
  expect(parsed).toEqual({
    rawTitle: name,
    title: 'OK Computer',
    alternativeTitles: [],
    year: 1997,
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    quality: 'FLAC 24bit',
    releaseGroup: 'GRP',
    edition: 'Remastered 2011',
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    music: {
      artist: 'Radiohead',
      discography: false,
      format: 'flac',
      lossless: true,
      bitDepth: 24,
      sampleRateKhz: 96,
    },
    proper: false,
    repack: false,
  });
  expect(ParsedReleaseSchema.parse(parsed)).toEqual(parsed);
});

it('reads every part of a scene name', () => {
  expect(parse('Artist_Name-Album_Title-(Deluxe_Edition)-2CD-2019-GRP')).toMatchObject({
    title: 'Album Title',
    year: 2019,
    quality: 'MP3',
    source: 'CD',
    edition: 'Deluxe Edition',
    releaseGroup: 'GRP',
    music: { artist: 'Artist Name', format: 'mp3', lossless: false },
  });
});

describe('the artist and album', () => {
  it.each([
    ['Artist Name - Album Title (2020) [FLAC]', 'Artist Name', 'Album Title', 2020],
    ['Artist - 1997 - Album [FLAC]', 'Artist', 'Album', 1997],
    ['Taylor Swift - 1989 (2014) [FLAC]', 'Taylor Swift', '1989', 2014],
    ['Prince - 1999 FLAC', 'Prince', '1999', undefined],
    ['Artist - Album 2019 WEB FLAC', 'Artist', 'Album', 2019],
    ['Artist - Album (2010) FLAC-GRP', 'Artist', 'Album', 2010],
    [
      "Oasis - (What's the Story) Morning Glory (1995) [FLAC]",
      'Oasis',
      "(What's the Story) Morning Glory",
      1995,
    ],
    ['VA - Summer Hits (2020) [MP3 256]', 'Various Artists', 'Summer Hits', 2020],
    ['Artist.Name.-.Album.Title.2001.MP3', 'Artist Name', 'Album Title', 2001],
    ['Artist_Name-Album_Title-WEB-2020-GRP', 'Artist Name', 'Album Title', 2020],
    ['Artist.Name-Album.Title-(CAT-123)-CD-FLAC-1997-GRP', 'Artist Name', 'Album Title', 1997],
    ['Artist-Album_Title_(Remastered)-WEB-2020-GRP', 'Artist', 'Album Title', 2020],
  ])('%s', (name, artist, title, year) => {
    const parsed = parse(name);
    expect(parsed.music?.artist).toBe(artist);
    expect(parsed.title).toBe(title);
    expect(parsed.year).toBe(year);
  });

  it('reads a name without an artist as all album', () => {
    const parsed = parse('Some Words Here 2001 FLAC');
    expect(parsed.title).toBe('Some Words Here');
    expect(parsed.music?.artist).toBeUndefined();
  });

  it('takes the edition out of the album, and leaves other brackets in', () => {
    expect(parse('Artist - Album (Deluxe Edition) (2017) [Hi-Res]')).toMatchObject({
      title: 'Album',
      edition: 'Deluxe Edition',
    });
    expect(parse('Artist - Album (Live) (2017) [FLAC]').title).toBe('Album (Live)');
  });
});

describe('discographies', () => {
  it('reads the years they span, and give no album or year', () => {
    const parsed = parse('Artist Name - Discography (1993-2016) [FLAC]');
    expect(parsed.title).toBeUndefined();
    expect(parsed.year).toBeUndefined();
    expect(parsed.music).toMatchObject({
      artist: 'Artist Name',
      discography: true,
      fromYear: 1993,
      toYear: 2016,
    });
  });

  it.each([
    'Artist - Complete Studio Albums (1990-2010) MP3 320',
    'Artist - 12 Albums [FLAC]',
    'Artist_Name-Discography-WEB-2020-GRP',
  ])('%s', (name) => {
    expect(parse(name).music?.discography).toBe(true);
  });
});

describe('the encoding', () => {
  it.each([
    ['Artist - Album (2020) [FLAC]', 'FLAC', { format: 'flac', lossless: true }],
    ['Artist - Album (2020) [FLAC 24bit-96kHz]', 'FLAC 24bit', { bitDepth: 24, sampleRateKhz: 96 }],
    ['Artist - Album (2020) [16-44.1] FLAC', 'FLAC', { bitDepth: 16, sampleRateKhz: 44.1 }],
    ['Artist - Album (2020) [24-192]', 'FLAC 24bit', { bitDepth: 24, sampleRateKhz: 192 }],
    ['Artist - Album (2020) Lossless', 'FLAC', { format: 'flac' }],
    ['Artist - Album (2020) [ALAC]', 'ALAC', { format: 'alac' }],
    ['Artist - Album (2020) Mp3 320kbps [PMEDIA]', 'MP3-320', { bitrateKbps: 320 }],
    ['Artist - Album (2020) [MP3 192]', 'MP3-192', { bitrateKbps: 192 }],
    ['Artist - Album (2020) [MP3 128kbps]', 'MP3-128', { bitrateKbps: 128 }],
    ['Artist - Album [2015] [MP3-V0]', 'MP3-V0', { vbr: 'V0' }],
    ['Artist - Album [2015] MP3 VBR V2', 'MP3-V2', { vbr: 'V2' }],
    ['Artist - Album [2015] MP3', 'MP3', { format: 'mp3' }],
    ['Artist - Album (2017) [AAC 256]', 'AAC-256', { format: 'aac', bitrateKbps: 256 }],
    ['Artist - Album (2017) [M4A]', 'AAC', { format: 'aac' }],
    ['Artist - Album (2017) [OGG]', 'Vorbis', { format: 'vorbis' }],
    ['Artist - Album (2017) [Opus]', 'Opus', { format: 'opus' }],
    ['Artist - Album (2017) [DSD64]', 'DSD', { format: 'dsd', lossless: true }],
    ['Artist - Album (2017) [FLAC + MP3]', 'FLAC', { format: 'flac' }],
  ])('%s', (name, quality, music) => {
    const parsed = parse(name);
    expect(parsed.quality).toBe(quality);
    expect(parsed.music).toMatchObject(music);
  });

  it('leaves the quality out when the name gives no format', () => {
    const parsed = parse('Artist - Album (2017)');
    expect(parsed.quality).toBeUndefined();
    expect(parsed.music?.format).toBeUndefined();
  });

  it('reads a scene name without a format as MP3', () => {
    expect(parse('Artist-Album-WEB-2020-GRP').quality).toBe('MP3');
    expect(parse('Artist-Album-WEB-FLAC-2020-GRP').quality).toBe('FLAC');
  });
});

describe('the source', () => {
  it.each([
    ['Artist - Album (2019) {CD} [FLAC]', 'CD'],
    ['Artist - Album (2019) [WEB FLAC]', 'WEB'],
    ['Artist - Album (2019) [Qobuz] FLAC', 'WEB'],
    ['Artist - Album (2018) [Vinyl] [24bit-96kHz]', 'Vinyl'],
    ['Artist - Album (2018) LP FLAC', 'Vinyl'],
    ['Artist-Album-VLS-2018-GRP', 'Vinyl'],
    ['Artist - Album (2018) [SACD] [DSD64]', 'SACD'],
    ['Artist - Album (2018) [Cassette] [FLAC]', 'Cassette'],
  ])('%s', (name, source) => {
    expect(parse(name).source).toBe(source);
  });

  it('reads no source from the album', () => {
    expect(parse('Artist - Vinyl Days (2018) [FLAC]')).toMatchObject({
      title: 'Vinyl Days',
    });
    expect(parse('Artist - Vinyl Days (2018) [FLAC]').source).toBeUndefined();
  });
});

it('reads proper and repack from the tags', () => {
  expect(parse('Artist-Album-PROPER-WEB-2020-GRP').proper).toBe(true);
  expect(parse('Artist - Repack Blues (2020) [FLAC]').repack).toBe(false);
});

it('never throws, and gives little for a name it cannot read', () => {
  for (const name of ['---', '[]', '()', '2020', 'FLAC', '- - -', 'a-b-c']) {
    expect(() => ParsedReleaseSchema.parse(parse(name))).not.toThrow();
  }
  expect(parse('???')).toMatchObject({ rawTitle: '???', alternativeTitles: [] });
});

it('reads 10,000 names in time', { timeout: 30_000 }, () => {
  const shapes = [
    'Artist Name - Album Title (Deluxe Edition) (2017) [FLAC 24-96] [GRP]',
    'Artist_Name-Album_Title-(CAT-123)-24BIT-96KHZ-WEB-FLAC-2021-GRP',
    'Artist - Discography (1993-2016) Mp3 320kbps',
    `${'a('.repeat(200)}${'-'.repeat(200)}`,
  ];
  const start = performance.now();
  for (let index = 0; index < 10_000; index += 1) {
    parse(`${String(index)} ${shapes[index % shapes.length] ?? ''}`);
  }
  expect(performance.now() - start).toBeLessThan(5000);
});
