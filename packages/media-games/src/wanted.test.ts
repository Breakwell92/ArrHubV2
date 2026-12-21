import { describe, expect, it } from 'vitest';
import { gameStatus, platformStatus, searchPlatforms } from './wanted.js';
import { gameItem } from './testing/game.js';

const states = [
  { platform: 'switch', monitored: true, hasFile: true },
  { platform: 'ps4', monitored: true, hasFile: false },
  { platform: 'windows', monitored: false, hasFile: false },
] as const;

describe('searchPlatforms', () => {
  it('is the platform chosen when searching', () => {
    expect(searchPlatforms(gameItem({ title: 'S' }, 'ps5'), () => states)).toEqual(['ps5']);
  });

  it('is every monitored platform without a file, or else every monitored one', () => {
    expect(searchPlatforms(gameItem({ title: 'S' }), () => states)).toEqual(['ps4']);
    const done = states.map((state) => ({ ...state, hasFile: state.monitored }));
    expect(searchPlatforms(gameItem({ title: 'S' }), () => done)).toEqual(['switch', 'ps4']);
    expect(searchPlatforms(gameItem({ title: 'S' }))).toEqual([]);
  });
});

describe('gameStatus', () => {
  it('is wanted while a monitored platform has no file', () => {
    expect(gameStatus({ monitored: true }, states, 1)).toBe('wanted');
    expect(gameStatus({ monitored: false }, states, 1)).toBe('downloaded');
  });

  it('is downloaded once every monitored platform has a file', () => {
    expect(gameStatus({ monitored: true }, [states[0]], 1)).toBe('downloaded');
  });

  it('goes by files without platforms', () => {
    expect(gameStatus({ monitored: true }, [], 0)).toBe('wanted');
    expect(gameStatus({ monitored: false }, [], 0)).toBe('missing');
    expect(gameStatus({ monitored: false }, [], 2)).toBe('downloaded');
  });

  it('gives each platform its own', () => {
    expect(states.map(platformStatus)).toEqual(['downloaded', 'wanted', 'missing']);
  });
});
