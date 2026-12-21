import { gameReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { matchGameRelease } from './match.js';
import { gameItem } from './testing/game.js';

const item = gameItem({ title: 'Starfall Odyssey II', year: 2019 });
const match = (name: string, platforms = ['switch'] as const) =>
  matchGameRelease(gameReleaseParser.parse(name), item, platforms);

describe('matchGameRelease', () => {
  it('takes the game for the platform searched for', () => {
    expect(match('Starfall.Odyssey.2.NSW-VENOM')).toEqual({ matches: true, episodes: [] });
    expect(match('Starfall Odyssey II GOTY Edition [NSP]').matches).toBe(true);
  });

  it('rejects another platform, naming it in ArrHub words', () => {
    expect(match('Starfall.Odyssey.II.PS4-DUPLEX')).toEqual({
      matches: false,
      reason: 'for PlayStation 4, not a platform searched for',
    });
  });

  it('takes a name without a platform only when one platform was searched for', () => {
    expect(match('Starfall Odyssey II (Europe)').matches).toBe(true);
    expect(
      matchGameRelease(gameReleaseParser.parse('Starfall Odyssey II (Europe)'), item, [
        'switch',
        'ps4',
      ]),
    ).toEqual({
      matches: false,
      reason: 'the release name says no platform',
    });
  });

  it('rejects updates, DLC, other titles and other years', () => {
    expect(match('Starfall.Odyssey.II.Update.v1.0.2.NSW-VENOM').matches).toBe(false);
    expect(match('Starfall.Odyssey.II.DLC.NSW-VENOM').matches).toBe(false);
    expect(match('Moonrise.Saga.NSW-VENOM')).toEqual({
      matches: false,
      reason: 'a different title: Moonrise Saga',
    });
    expect(match('Starfall.Odyssey.II.2004.NSW-GRP').matches).toBe(false);
    expect(match('...')).toEqual({ matches: false, reason: 'no title in the release name' });
  });

  it('takes any platform when there is none to keep to', () => {
    expect(
      matchGameRelease(gameReleaseParser.parse('Starfall.Odyssey.II.PS4-GRP'), item, []).matches,
    ).toBe(true);
  });
});
