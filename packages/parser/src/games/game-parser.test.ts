import { ParsedReleaseSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { gameReleaseParser } from './game-parser.js';

// Made-up names in the shapes scene groups, repackers and No-Intro use.
const parse = (name: string) => ParsedReleaseSchema.parse(gameReleaseParser.parse(name));

describe('the game release parser', () => {
  it.each([
    ['Starfall.Odyssey.NSW-VENOM', 'Starfall Odyssey', 'switch', 'VENOM'],
    ['Starfall_Odyssey_USA_PS3-GROUP', 'Starfall Odyssey', 'ps3', 'GROUP'],
    ['Starfall.Odyssey.EUR.MULTi5.PS2.DVD-GRP', 'Starfall Odyssey', 'ps2', 'GRP'],
    ['Starfall.Odyssey.PS4-DUPLEX', 'Starfall Odyssey', 'ps4', 'DUPLEX'],
    ['Starfall Odyssey PS5 PPSA01234 v1.002', 'Starfall Odyssey', 'ps5', undefined],
    ['Starfall.Odyssey.XBOX360-COMPLEX', 'Starfall Odyssey', 'xbox_360', 'COMPLEX'],
    ['Starfall.Odyssey.Xbox.Series.X-GRP', 'Starfall Odyssey', 'xbox_series', 'GRP'],
    ['Starfall.Odyssey.PAL.WII-GRP', 'Starfall Odyssey', 'wii', 'GRP'],
    ['Starfall.Odyssey.WiiU-GRP', 'Starfall Odyssey', 'wii_u', 'GRP'],
    ['Starfall.Odyssey.JPN.3DS-GRP', 'Starfall Odyssey', 'nintendo_3ds', 'GRP'],
    ['Starfall.Odyssey.MacOSX-GRP', 'Starfall Odyssey', 'macos', 'GRP'],
    ['Starfall.Odyssey.Linux-GRP', 'Starfall Odyssey', 'linux', 'GRP'],
    ['Starfall Odyssey v1.4.2 (Android) [APK]', 'Starfall Odyssey', 'android', undefined],
    ['Starfall.Odyssey.v1.4.2.Android-GRP', 'Starfall Odyssey', 'android', 'GRP'],
    ['Starfall Odyssey.apk', 'Starfall Odyssey', 'android', undefined],
    ['Android.Odyssey.NSW-GRP', 'Android Odyssey', 'switch', 'GRP'],
    ['Starfall.Odyssey-CODEX', 'Starfall Odyssey', 'windows', 'CODEX'],
    ['Starfall Odyssey [FitGirl Repack]', 'Starfall Odyssey', 'windows', 'FitGirl Repack'],
    ['Starfall Odyssey (USA).sfc', 'Starfall Odyssey', 'snes', undefined],
    ['Starfall Odyssey (Europe) (En,Fr,De).gba', 'Starfall Odyssey', 'game_boy_advance', undefined],
    ['Starfall Odyssey [NSP]', 'Starfall Odyssey', 'switch', undefined],
    ['Starfall Odyssey (Switch) [XCI]', 'Starfall Odyssey', 'switch', undefined],
    ['Starfall.Odyssey.DC.PAL-GRP', 'Starfall Odyssey', 'dreamcast', 'GRP'],
    ['Starfall.Odyssey.N64-GRP', 'Starfall Odyssey', 'n64', 'GRP'],
    ['Starfall Odyssey (Japan) (Rev 1).md', 'Starfall Odyssey', 'mega_drive', undefined],
  ])('reads %s', (name, title, platform, group) => {
    const parsed = parse(name);
    expect(parsed.title).toBe(title);
    expect(parsed.platform).toBe(platform);
    expect(parsed.releaseGroup).toBe(group);
  });

  it('reads regions in order', () => {
    expect(parse('Starfall Odyssey (USA, Europe) (En,Fr,De)').game?.regions).toEqual([
      'north_america',
      'europe',
    ]);
    expect(parse('Starfall.Odyssey.EUR.PS2-GRP').game?.regions).toEqual(['europe']);
    expect(parse('Starfall.Odyssey.NTSC-J.PS2-GRP').game?.regions).toEqual(['japan']);
    expect(parse('Starfall.Odyssey.NSW-VENOM').game?.regions).toEqual([]);
  });

  it('reads languages without taking a region for one', () => {
    const multi = parse('Starfall.Odyssey.EUR.MULTi5.PS2-GRP');
    expect(multi.languageTokens).toEqual(['MULTi5']);
    const listed = parse('Starfall Odyssey (Europe) (En,Fr,De,Es)');
    expect(listed.audioLanguages).toEqual(['en', 'fr', 'de', 'es']);
    expect(listed.languageTokens).toEqual(['En,Fr,De,Es']);
    const japan = parse('Starfall.Odyssey.JAP.PS2-GRP');
    expect(japan.audioLanguages).toEqual([]);
    expect(parse('Starfall.Odyssey.GERMAN.PS4-GRP').audioLanguages).toEqual(['de']);
  });

  it('reads versions, updates and DLC', () => {
    const update = parse('Starfall.Odyssey.Update.v1.2.3.NSW-VENOM');
    expect(update.title).toBe('Starfall Odyssey');
    expect(update.game).toMatchObject({ version: '1.2.3', update: true, dlc: false });

    const withUpdate = parse('Starfall.Odyssey.v1.0.4.incl.Update.NSW-GRP');
    expect(withUpdate.game).toMatchObject({ version: '1.0.4', update: false, dlc: false });

    const dlc = parse('Starfall.Odyssey.DLC.Pack.NSW-GRP');
    expect(dlc.title).toBe('Starfall Odyssey');
    expect(dlc.game).toMatchObject({ dlc: true, update: false });

    expect(parse('Starfall Odyssey + All DLCs [FitGirl Repack]').game?.dlc).toBe(false);
    expect(parse('Starfall.Odyssey.Build.12345-GRP').game?.version).toBe('build 12345');
    expect(parse('Starfall Odyssey (USA) (Rev 1)').game?.version).toBe('Rev 1');
  });

  it('keeps platform words that belong to the title', () => {
    expect(parse('Switch.Story.Remix.NSW-GRP').title).toBe('Switch Story Remix');
    expect(parse('Pocket.Switch.Sports.NSW-GRP')).toMatchObject({
      title: 'Pocket Switch Sports',
      platform: 'switch',
    });
    expect(parse('World.of.Starfall.PS4-GRP').title).toBe('World of Starfall');
  });

  it('reads a year, PROPER and the format', () => {
    const parsed = parse('Starfall.Odyssey.2019.PROPER.PS4-GRP');
    expect(parsed).toMatchObject({ title: 'Starfall Odyssey', year: 2019, proper: true });
    expect(parse('Starfall.Odyssey.NSW.XCI-GRP').container).toBe('xci');
    expect(parse('Starfall Odyssey (Europe).chd').container).toBe('chd');
  });

  it('gives a name it cannot read back with little more than the name', () => {
    expect(parse('...')).toMatchObject({ rawTitle: '...', alternativeTitles: [] });
    expect(parse('...').title).toBeUndefined();
  });

  it('reads long and hostile names quickly', () => {
    const names = [
      'a.'.repeat(500),
      `${'Starfall.'.repeat(100)}NSW-GRP`,
      '(En,'.repeat(200),
      'v1.'.repeat(300),
      `${'[x'.repeat(300)}]`,
      `${'Update.incl.'.repeat(80)}DLC`,
    ];
    const start = performance.now();
    for (let round = 0; round < 20; round += 1) for (const name of names) parse(name);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
