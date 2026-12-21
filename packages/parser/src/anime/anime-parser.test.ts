// Some names follow the anime parser tests in Sonarr (src/NzbDrone.Core.Test/ParserTests).
// Copyright the Sonarr contributors, GPL-3.0. The rest were written for ArrHub, not taken from the
// golden names.
import { ParsedReleaseSchema } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import { animeReleaseParser } from './anime-parser.js';

const parse = (name: string) => animeReleaseParser.parse(name);
const upTo = (last: number, first = 1) =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

it.each([
  ['[SubsPlease] Sousou no Frieren - 28 (1080p) [A1B2C3D4].mkv', 'Sousou no Frieren', [28]],
  ['[ASW] Kaiju No. 8 - 11 [1080p HEVC x265 10Bit][AAC]', 'Kaiju No. 8', [11]],
  ['[HorribleSubs] Boku no Hero Academia - 88 [1080p].mkv', 'Boku no Hero Academia', [88]],
  ['One Piece - 1100 [1080p][Multiple Subtitle][ABCDE123]', 'One Piece', [1100]],
  ['[Anime Land] Detective Conan 1123 (WEBRip 1080p Hi10P AAC) RAW', 'Detective Conan', [1123]],
  ['[SallySubs] Mob Psycho 100 III - 12 END [BD 1080p FLAC]', 'Mob Psycho 100 III', [12]],
  ['[ANi] 怪獸8號 - 03 [1080P][Baha][WEB-DL][AAC AVC][CHT][MP4]', '怪獸8號', [3]],
  [
    '[Nekomoe kissaten][Ore dake Level Up na Ken S2][07][1080p][CHS]',
    'Ore dake Level Up na Ken',
    [7],
  ],
  [
    '[Raze] Made in Abyss - Retsujitsu no Ougonkyou - 01-12 [1080p]',
    'Made in Abyss - Retsujitsu no Ougonkyou',
    upTo(12),
  ],
  ['[Erai-raws] Pluto - 01 ~ 08 [1080p][Multiple Subtitle]', 'Pluto', upTo(8)],
  ['[Moozzi2] Gintama - 001 ~ 367 (BD 1920x1080 x.264 Flac)', 'Gintama', upTo(367)],
  ['Naruto Shippuden 001-500 [Dual Audio] [1080p] [x265]', 'Naruto Shippuden', upTo(500)],
  ['[Group] Title Episode 99-100 [1080p]', 'Title', [99, 100]],
  ['[Group] Title 第1008話 [1080P]', 'Title', [1008]],
])('reads the absolute episodes of %s', (name, title, absoluteEpisodes) => {
  expect(parse(name)).toMatchObject({ title, absoluteEpisodes, episodes: [], complete: false });
});

it.each([
  ['[Judas] Vinland Saga S2 - 24 [1080p][HEVC x265 10bit]', 'Vinland Saga', [2], [24]],
  ['[Erai-raws] Dandadan 2nd Season - 05 [1080p CR WEB-DL]', 'Dandadan', [2], [5]],
  ['[Some-Stuffs] Yuru Camp Season 3 - 04 (1080p) [AAC]', 'Yuru Camp', [3], [4]],
  [
    '[Nii-sama] Mahouka Koukou no Rettousei S3 - 13 END [WEB 1080p]',
    'Mahouka Koukou no Rettousei',
    [3],
    [13],
  ],
  ['[UHA-WINGS][Title S02][01][x264 1080p][CHT]', 'Title', [2], [1]],
  // The season is a note about the episode, not a season pack.
  ['[Golumpa] Spy x Family - 37 (Spy x Family Season 2) [English Dub]', 'Spy x Family', [2], [37]],
])(
  'reads a season beside the absolute episodes of %s',
  (name, title, seasons, absoluteEpisodes) => {
    expect(parse(name)).toMatchObject({ title, seasons, absoluteEpisodes, complete: false });
  },
);

it.each([
  ['[EMBER] Oshi no Ko S02E13 [1080p] [Dual Audio HEVC WEBRip DDP]', [2], [13]],
  ['[Tsundere-Raws] Blue Lock - 2x05 VOSTFR (CR) [WEB 1080p x264 AAC]', [2], [5]],
  ['[Yameii] The Apothecary Diaries - S02E05 [English Dub] [CR WEB-DL 720p]', [2], [5]],
])('reads the season and episode of %s', (name, seasons, episodes) => {
  expect(parse(name)).toMatchObject({ seasons, episodes, complete: false });
});

it('reads the absolute episodes that follow a season and episode', () => {
  expect(
    parse('[RlsGrp] Title (2010) - S01E01-02 - 001-002 - Episode Title HDTV-720p v2'),
  ).toMatchObject({ seasons: [1], episodes: [1, 2], absoluteEpisodes: [1, 2], version: 2 });
});

it.each([
  ['[LowPower-Raws] Haikyuu!! S4 (BD 1080P x264 FLAC)', [4], true],
  ['Fullmetal Alchemist Brotherhood (2009) S01 1080p BluRay Dual Audio x265-ANON', [1], true],
  ['[Judas] Yofukashi no Uta (Call of the Night) (Season 1) [1080p]', [1], true],
  ['[Anime Time] Title (Season 1,2,3 + OVA + Movie) [BD] [Batch]', [1, 2, 3], true],
  ['[Group] Title S01-S03 [BD 1080p]', [1, 2, 3], true],
  ['[Group] Title S02 Part 2 [1080p]', [2], false],
])('reads the seasons of %s', (name, seasons, complete) => {
  expect(parse(name)).toMatchObject({ seasons, episodes: [], absoluteEpisodes: [], complete });
});

it.each([
  ['[Coalgirls] Clannad After Story (1920x1080 Blu-Ray FLAC) [Batch]', 'Clannad After Story'],
  ['[MTBB] Ping Pong the Animation - Vol.1 (BD 1080p) [Batch]', 'Ping Pong the Animation'],
  ['[Sokudo] Cowboy Bebop (1998) [BD 1080p x265 10bit Dual-Audio FLAC] (Batch)', 'Cowboy Bebop'],
  ['[Group] Title Complete [1080p]', 'Title'],
])('reads a batch without numbers in %s', (name, title) => {
  expect(parse(name)).toMatchObject({ title, absoluteEpisodes: [], complete: true });
});

it.each([
  ['[SubsPlease] Kusuriya no Hitorigoto - 25v2 (720p) [ABCDEF12].mkv', 2],
  ['[DameDesuYo] Kimetsu no Yaiba - Katanakaji no Sato-hen - 11v2 (1920x1080 10bit AAC)', 2],
  ['[Group] Title - 01-12v3 [1080p]', 3],
  ['Kill.la.Kill.S01.v2.1080p-Hi10p.BluRay.FLAC2.0.x264-CTR', 2],
  ['[SavI0r-Pro] Princess Principal + Movies + OVAs v2 [BD][1080p]', 2],
])('reads the version of %s', (name, version) => {
  expect(parse(name).version).toBe(version);
});

it.each([
  [
    '[sam] Hibike! Euphonium OVA - Ensemble Contest-hen [BD 1080p FLAC]',
    'Hibike! Euphonium',
    'ova',
  ],
  ['[Underwater] Another OVA - The Other -Karma- (BD 1080p) [3A561D0E].mkv', 'Another', 'ova'],
  [
    '[Anime Time] Blue Exorcist - Shimane Illuminati Saga - ONA [1080p]',
    'Blue Exorcist - Shimane Illuminati Saga',
    'ona',
  ],
  [
    '[Arid] Violet Evergarden - The Movie (BDRip 1080p HEVC FLAC) [Dual Audio]',
    'Violet Evergarden - The Movie',
    'movie',
  ],
  [
    '[Group] Jujutsu Kaisen 0 Movie (Gekijouban Jujutsu Kaisen 0) [BD 1080p]',
    'Jujutsu Kaisen 0',
    'movie',
  ],
  ['[Group] Title - NCOP [BD 1080p]', 'Title', 'special'],
  ['[Group] Title - S00E03 [1080p]', 'Title', 'special'],
])('reads the extra in %s', (name, title, special) => {
  expect(parse(name)).toMatchObject({ title, special });
});

it.each([
  // A half episode or an episode 0 has no number of its own.
  ['[SubsPlease] Bocchi the Rock! - 12.5 (1080p) [11223344].mkv', 'Bocchi the Rock!', []],
  ['[SubsPlease] Mushoku Tensei S2 - 00 (1080p) [AABBCCDD].mkv', 'Mushoku Tensei', [2]],
  [
    '[Underwater-FFF] Saenai Heroine no Sodatekata Flat - 00 (OVA) [BD 1080p]',
    'Saenai Heroine no Sodatekata Flat',
    [],
  ],
])('reads no episode number in %s', (name, title, seasons) => {
  expect(parse(name)).toMatchObject({ title, seasons, absoluteEpisodes: [], complete: false });
});

it.each([
  [
    '[桜都字幕组] 葬送的芙莉莲 / Sousou no Frieren [27][1080P][简繁内封]',
    'Sousou no Frieren',
    ['葬送的芙莉莲'],
  ],
  [
    '[LoliHouse] 我推的孩子 / Oshi no Ko - 15 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕]',
    'Oshi no Ko',
    ['我推的孩子'],
  ],
  [
    '【喵萌奶茶屋】★10月新番★[药屋少女的呢喃 / Kusuriya no Hitorigoto][24][1080p][简日双语]',
    'Kusuriya no Hitorigoto',
    ['药屋少女的呢喃'],
  ],
  [
    '[Cleo] Neon Genesis Evangelion | Shin Seiki Evangelion (1995) [Dual Audio 10bit BD1080p]',
    'Neon Genesis Evangelion',
    ['Shin Seiki Evangelion'],
  ],
  [
    '[Lazy Lily] Tokyo Ghoul √A - 12 [1080p] (Tokyo Ghoul Root A)',
    'Tokyo Ghoul √A',
    ['Tokyo Ghoul Root A'],
  ],
  [
    '[Ember] Dr. Stone S04E10 [1080p] [HEVC WEBRip DDP] (Dr. Stone: Science Future)',
    'Dr. Stone',
    ['Dr. Stone: Science Future'],
  ],
  [
    '[Yameii] Re ZERO - S03E08 [English Dub] (Re:Zero kara Hajimeru Isekai Seikatsu | Season 3)',
    'Re ZERO',
    ['Re:Zero kara Hajimeru Isekai Seikatsu'],
  ],
  [
    '[ToonsHub] Solo Leveling S02E05 1080p CR WEB-DL (Ore dake Level Up na Ken, Dual-Audio, Multi-Subs)',
    'Solo Leveling',
    ['Ore dake Level Up na Ken'],
  ],
  [
    '[Anime Time] Skeleton Knight [BD] [Dual Audio][1080p] [Batch] Gaikotsu Kishi-sama',
    'Skeleton Knight',
    ['Gaikotsu Kishi-sama'],
  ],
  [
    '[Kyoma] Shin Kaitei Gunkan | Super Atragon | 新海底軍艦 (1995) OVA [DVDRip]',
    'Shin Kaitei Gunkan',
    ['Super Atragon', '新海底軍艦'],
  ],
  [
    '[ProRemux666] Cleopatra D.C. (1989) - OVA (JPN Blu-ray Remux) | クレオパトラD.C. OVA',
    'Cleopatra D.C.',
    ['クレオパトラD.C.'],
  ],
  // A comma between two whole titles.
  [
    'Title.Movie.1080p.BluRay.x264-GRP (Long Title One: The First Part, Long Title Two: The Other Part)',
    'Title Movie',
    ['Long Title One: The First Part', 'Long Title Two: The Other Part'],
  ],
])('reads the titles of %s', (name, title, alternativeTitles) => {
  expect(parse(name)).toMatchObject({ title, alternativeTitles });
});

it.each([
  ['[Commie] Monogatari Series - Off & Monster Season - 03 [BD 1080p AAC]', 'Commie'],
  ['[Anime Time] Mushoku Tensei (Season 2) [BD] [Dual Audio][1080p] [Batch]', 'Anime Time'],
  ['[0000] Tokko 1-13 DVD Hi10 [English & Spanish Dub]', '0000'],
  ['Kill.la.Kill.S01.1080p.BluRay.FLAC2.0.x264-CTR (English Dubbed Dual Audio)', 'CTR'],
  ['Perfect.Blue.1997.2160p.UHD.Blu-ray.Remux.HEVC.TrueHD.5.1-CiNEPHiLES [4K]', 'CiNEPHiLES'],
  [
    '[HorribleSubs] Title! S01 [Web][MKV][h264][720p][AAC 2.0][Softsubs (HorribleSubs)]',
    'HorribleSubs',
  ],
  ['Title 2017 [Blu-ray][MKV][h264][1080p][Dual Audio][Softsubs (-ZR-)]', '-ZR-'],
  ['DS Anime Soushuuhen 98 OVA [ARR]', 'ARR'],
  ['Title - S03 MULTi VF/VOSTFR [BD 1080p Opus E-AC3] (Darki) | FRENCH', 'Darki'],
  ['Title Season 1 (English Dub) (HIDIVE, x264, MKV, AAC) (Golumpa Repost) [1080p]', 'Golumpa'],
])('reads the group of %s', (name, releaseGroup) => {
  expect(parse(name).releaseGroup).toBe(releaseGroup);
});

it.each([
  ['[BDMV] Title - Season 1 [BD BOX][JPN]', undefined],
  ['[JPN-ENG] Title : Season 01 S01 [2015] 1080p BDRip', undefined],
  ['[台配] 博人传 (Boruto) (Episode 1-156) [國語]', undefined],
  ['[DVD_ISO] Title {Season 1-2} (US, Cinedigm Corp.)', undefined],
])('reads no group from the first bracket of %s', (name, releaseGroup) => {
  expect(parse(name).releaseGroup).toBe(releaseGroup);
});

it.each([
  ['[HorribleSubs] Title - 01 [Web][MKV][h264][1080p]', 'WEBDL-1080p', 'WEB-DL'],
  // Sonarr calls a WEB release without a resolution 720p.
  ['[HorribleSubs] Title - 01 [Web][MKV][h264][AAC 2.0]', 'WEBDL-720p', 'WEB-DL'],
  ['[Kawaiika-Raws] (2013) Kaze Tachinu [BDRip 1920x1040 HEVC FLAC]', 'Bluray-1080p', 'BluRay'],
  ['[BDMV][Title S01][BD BOX][JPN]', 'BR-DISK', 'BluRay'],
])('reads the quality of %s', (name, quality, source) => {
  expect(parse(name)).toMatchObject({ quality, source });
});

it.each([
  ['[Group] Title - 01 [CHS]', [], ['zh-Hans'], ['CHS']],
  ['[Group] Title - 01 [BIG5]', [], ['zh-Hant'], ['BIG5']],
  ['[Group][Title][01][简繁日内封]', [], ['zh-Hans', 'zh-Hant', 'ja'], ['简繁日内封']],
  ['[Group][Title][01][CHS_JP][简日内嵌]', [], ['zh-Hans', 'ja'], ['CHS', 'JP', '简日内嵌']],
  [
    '[Erai-raws] Title - 14 (JA) [1080p CR WEB-DL AVC AAC][MultiSub]',
    ['ja'],
    [],
    ['JA', 'MultiSub'],
  ],
  ['[Group] Title - S02E10 [1080P][Eng-Subs] (Weekly)', [], ['en'], ['Eng-Subs']],
  [
    'Title (2024) [JPN Blu-ray Remux | JPN & ENG audio + ENG softsubs]',
    ['ja', 'en'],
    ['en'],
    ['JPN', 'ENG', 'softsubs'],
  ],
  ['[Group] Title - S01 [BD] [OV] [OmU] [DF] [Synchro]', [], ['de'], ['OV', 'OmU', 'DF']],
  [
    '[Erai-raws] Pluto - 01 [1080p][Multiple Subtitle] [ENG][POR-BR][FRE]',
    [],
    ['en', 'pt', 'fr'],
    ['ENG'],
  ],
  ['[Group] Title - 01 [English-translated]', [], ['en'], ['English-translated']],
  ['[Group] Title - 01 [Subtítulos en Español]', [], ['es'], ['Subtítulos en Español']],
  // On a Blu-ray disc, JPN says where the disc was made.
  ['[nekotan][BDMV][Title S01][BD BOX][JPN]', [], [], []],
])('keeps the language words of %s', (name, audio, subtitles, tokens) => {
  const release = parse(name);
  expect(release.audioLanguages).toEqual(audio);
  expect(release.subtitleLanguages).toEqual(subtitles);
  expect(release.languageTokens).toEqual(expect.arrayContaining(tokens));
});

it('decides no language from a claim alone', () => {
  expect(parse('[Group] Title - 01 [1080p][Dual Audio][Multi-Subs]')).toMatchObject({
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: expect.arrayContaining(['Dual Audio', 'Multi-Subs']) as unknown,
  });
});

it.each([
  ['[Doki] Kanon (2006) - 24 (1280x720 h264 BD FLAC) [12345678]', 'Kanon', 2006],
  ['[DKB] Ranma ½ (2024) - S03E12 [1080p][END]', 'Ranma ½', 2024],
  ['[Group] Tokyo 2040 01-26 (1998) [DVD]', 'Tokyo 2040', 1998],
  ['[Inka-Subs] Rokudenashi Blues 1993 (1993) [VHS]', 'Rokudenashi Blues 1993', 1993],
  ['[Kametsu] Akira (1988) (BD 1080p Hi10 FLAC) [Dual-Audio]', 'Akira', 1988],
])('reads the year of %s', (name, title, year) => {
  expect(parse(name)).toMatchObject({ title, year });
});

it('reads a Russian name and leaves the voice studios out of the titles', () => {
  const release = parse(
    'Вайолет Эвергарден / Violet Evergarden [S01 + Special + Movies] (2018-2020) BDRip-HEVC 1080p | Reanimedia, AniLibria',
  );
  expect([release.title, ...release.alternativeTitles]).toEqual([
    'Вайолет Эвергарден',
    'Violet Evergarden',
  ]);
});

it.each(['', ' ', '[]', '[Group]', '- 01', '[01]', 'v2', '★★★', '【】', '|||'])(
  'reads %j without throwing',
  (name) => {
    expect(parse(name).rawTitle).toBe(name);
  },
);

it.each([
  '[Group] Title S01E00 [1080p]',
  '[Group] Title - S00E00',
  '[Group] Title 0x00',
  '[Group] Title S00 - 00',
  '[Group] Title - 00-00',
  '[Group] Title [00]',
  '[Group] Title Season 0',
])('gives numbers the contract allows for %s', (name) => {
  expect(ParsedReleaseSchema.safeParse(parse(name)).error).toBeUndefined();
});

it.each([
  ['[Kawaiika-Raws] (2019) Shingeki no Kyojin S3, Part 2 [BDRip 1920x1080 HEVC FLAC]', 2],
  ['[KaiDubs] Attack on Titan - S04 - The Final Season - Part 1 - [720p] [English Dub]', 1],
  ['[Anime Time] Bleach: Thousand-Year Blood War (Cour 4) Episodes 41-50 [1080p] [Batch]', 4],
  ['[Erai-raws] Yozakura-san Chi no Daisakusen 2nd Season Part 2 - 11 [720p]', 2],
  ['[AL] Series.Title.S04E17-28.Part.2.German.DL.DTS.1080p.BluRay.x264-Pudding', 2],
  ['[SubsPlease] Shingeki no Kyojin - The Final Season Part 2 - 05 (1080p)', 2],
  ['[Group] Mushoku Tensei 2nd Cour - 03 [1080p]', 2],
  ['[Group] Title Part II - 03 [1080p]', 2],
])('reads the part of the season in %s', (name, part) => {
  expect(parse(name).part).toBe(part);
});

it('reads no part from a note after the numbers, or from a name without one', () => {
  const arc =
    '[EMBER] Jujutsu Kaisen S03E11 [1080p] (Jujutsu Kaisen: Shimetsu Kaiyuu Zenpen | The Culling Game Part 1)';
  expect(parse(arc).part).toBeUndefined();
  expect(parse('[SubsPlease] Sousou no Frieren - 28 (1080p)').part).toBeUndefined();
  expect(parse('[Group] Title Party - 03 [1080p]').part).toBeUndefined();
});

it('reads the episode after a cour, as after a part', () => {
  expect(parse('[Group] Dr. Stone S3 Cour 2 - 05 [1080p]')).toMatchObject({
    title: 'Dr. Stone',
    seasons: [3],
    absoluteEpisodes: [5],
    complete: false,
    part: 2,
  });
  expect(parse('[Group] Dr. Stone S3 Cour 2 [1080p]')).toMatchObject({
    seasons: [3],
    complete: false,
    part: 2,
  });
});
