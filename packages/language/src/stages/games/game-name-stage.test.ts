import type {
  IndexerId,
  LanguageStageContext,
  LanguageStageRelease,
  ReleaseId,
} from '@arrhub/contracts';
import { gameReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { readNameClaim, ReleaseNameStage } from '../name/name-stage.js';
import { GameReleaseNameStage } from './game-name-stage.js';
import { readGameName } from './read-game-name.js';

const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);

const release = (name: string): LanguageStageRelease => ({
  id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
  parsed: gameReleaseParser.parse(name),
  releaseName: name,
  indexerId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as IndexerId,
  sizeBytes: 1,
  categories: [],
  attributes: {},
  createdAt: at,
});

const read = (name: string) => readGameName(release(name));

describe('readGameName', () => {
  it.each([
    // The name lists every language.
    [
      'Pocket Courier (Europe) (En,Fr,De,Es,It)',
      ['en', 'fr', 'de', 'es', 'it'],
      0.9,
      'language_list',
    ],
    ['Sky Lancer Advance (Japan) (En,Ja)', ['en', 'ja'], 0.9, 'language_list'],
    // Scene names tag a language only when the release isn't in English.
    ['Kite.Racers.GERMAN-RUNE', ['de'], 0.8, 'named_audio'],
    ['Tidebreaker.ENGLISH.NSW-SUXXORS', ['en'], 0.9, 'named_audio'],
    ['Iron.Lullaby.MULTi3.ENG.FRE.GER-PROPHET', ['en', 'fr', 'de'], 0.75, 'multi_audio'],
    // MULTi outside Asia includes English.
    ['Starfall.Odyssey.EUR.MULTi5.NSW-VENOM', ['en'], 0.9, 'multi_audio'],
    ['Rook.and.Rampart.MULTi9-CODEX', ['en'], 0.9, 'multi_audio'],
    ['Echo Foundry [NSP] [EUR] [MULTi6]', ['en'], 0.85, 'multi_audio'],
    // MULTi in an Asian release may or may not hold English, so it stays unsure.
    ['Pixel.Pilgrim.ASIA.MULTi4.NSW-BigBlueBox', ['en'], 0.65, 'multi_audio'],
    ['Saltmarsh.Saga.JPN.MULTi3.NSW-SUXXORS', ['ja', 'en'], 0.6, 'multi_audio'],
    // Regions.
    ['Pocket Courier (USA)', ['en'], 0.85, 'region'],
    ['Twinbell Quest (Europe)', ['en'], 0.8, 'region'],
    ['Pocket Courier (Japan)', ['ja'], 0.85, 'region'],
    ['Pocket Courier (Germany)', ['de'], 0.8, 'region'],
    ['Pocket Courier (Japan, USA)', ['en'], 0.75, 'region'],
    ['Twinbell Quest (Brazil)', ['pt'], 0.7, 'region'],
    ['Brass.Lantern.CHN.NSW-BigBlueBox', ['zh'], 0.65, 'region'],
    // Japanese Switch and PS4 images are often shared across Asia, with English.
    ['Paper.Comet.JPN.NSW-SUXXORS', ['ja'], 0.7, 'region'],
    ['Cinder Run PS4 JPN PKG', ['ja'], 0.7, 'region'],
    // A habit that agrees with the region adds a little.
    ['Ashen.Vale.USA.NSW-BigBlueBox', ['en'], 0.9, 'region'],
    // The group's habit, when the name says nothing.
    ['Lantern.Keep-CODEX', ['en'], 0.85, 'group_habit'],
    ['Frostline Rally v2.0.1 [FitGirl Repack]', ['en'], 0.8, 'group_habit'],
    ['Velvet Circuit [xatab]', ['ru', 'en'], 0.75, 'group_habit'],
    ['Квилл и Компас [Chovka]', ['ru', 'en'], 0.75, 'group_habit'],
    ['Неоновая гавань', ['ru'], 0.55, 'russian_title'],
  ])('reads %s', (name, audio, confidence, basis) => {
    expect(read(name)).toMatchObject({ audio, confidence, basis });
  });

  it('says nothing when neither the name nor the group does', () => {
    expect(read('Starfall Odyssey')).toBeUndefined();
    expect(read('Copper.Sky.PS4-DUPLEX')).toBeUndefined();
    expect(read('Glimmer.Deep.ASIA.NSW-SomeGroup')).toBeUndefined();
  });

  it('lets a Japanese region win over a group that usually releases English', () => {
    expect(read('Rook.and.Rampart.JPN.NSW-VENOM')).toMatchObject({ audio: ['ja'] });
  });
});

describe('GameReleaseNameStage', () => {
  it('gives a release_name signal with the language words as evidence', async () => {
    const stage = new GameReleaseNameStage({ now });
    const result = await stage.evaluate(release('Starfall.Odyssey.EUR.MULTi5.NSW-VENOM'));
    expect(result?.signal).toEqual({
      stage: 'release_name',
      audioLanguages: ['en'],
      subtitleLanguages: [],
      confidence: 0.9,
      reasons: ['MULTi5: 5 languages, which include English, as VENOM usually releases'],
      evidence: 'MULTi5',
      checkedAt: at,
    });
  });

  it('weighs the confidence by the group and indexer record', async () => {
    const claims: string[] = [];
    const stage = new GameReleaseNameStage({
      now,
      reputation: {
        trust: (kind, _key, claim) => {
          claims.push(`${kind}:${claim}`);
          return kind === 'release_group' ? 0 : undefined;
        },
      },
    });
    const result = await stage.evaluate(release('Paper.Comet.JPN.NSW-SUXXORS'));
    expect(result?.signal?.confidence).toBe(0.42);
    expect(claims).toEqual(['release_group:region', 'indexer:region']);
  });

  it('says nothing for a name that says nothing', async () => {
    const stage = new GameReleaseNameStage({ now });
    expect(await stage.evaluate(release('Starfall Odyssey'))).toBeUndefined();
  });
});

describe('the release name stage for games', () => {
  const context = (mediaType: 'game' | 'film'): LanguageStageContext => ({
    title: { mediaType, title: 'A game' },
    preference: 'english_required',
    signals: [],
    findings: {},
  });

  it('reads game releases by the games rules', async () => {
    const stage = new ReleaseNameStage({ now });
    const japanese = await stage.evaluate(release('Pocket Courier (Japan)'), context('game'));
    expect(japanese?.signal).toMatchObject({ audioLanguages: ['ja'], confidence: 0.85 });
    // The video rules read no region words.
    expect(
      await stage.evaluate(release('Pocket Courier (Japan)'), context('film')),
    ).toBeUndefined();
  });

  it('gives reputation the games claim', () => {
    const title = { mediaType: 'game' as const };
    expect(readNameClaim(release('Pocket Courier (Japan)'), title)).toEqual({
      audio: ['ja'],
      basis: 'region',
    });
    expect(readNameClaim(release('Lantern.Keep-CODEX'), title)).toEqual({
      audio: ['en'],
      basis: 'group_habit',
    });
  });
});
