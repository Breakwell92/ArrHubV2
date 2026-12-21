import type { WantedGamePlatform } from '@arrhub/contracts';
import { GamePlatformSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { platformNames, searchOrder, withPlatform } from './platforms';

const wanted: WantedGamePlatform[] = [
  { platform: 'windows', monitored: true, status: 'downloaded' },
  { platform: 'ps2', monitored: false, status: 'missing' },
  { platform: 'switch', monitored: true, status: 'wanted' },
];

describe('platforms', () => {
  it('names every platform the contract knows', () => {
    for (const platform of GamePlatformSchema.options) {
      expect(platformNames[platform].name).not.toBe('');
      expect(platformNames[platform].short.length).toBeLessThanOrEqual(8);
    }
  });

  it('offers wanted platforms first when searching', () => {
    expect(searchOrder(wanted).map(({ platform }) => platform)).toEqual([
      'switch',
      'ps2',
      'windows',
    ]);
  });

  it('adds, monitors and removes a platform, keeping the order', () => {
    expect(withPlatform(wanted, { add: 'ps5' }).map(({ platform }) => platform)).toEqual([
      'windows',
      'ps2',
      'switch',
      'ps5',
    ]);
    expect(withPlatform(wanted, { add: 'switch' })).toHaveLength(3);
    expect(withPlatform(wanted, { remove: 'ps2' }).map(({ platform }) => platform)).toEqual([
      'windows',
      'switch',
    ]);
    expect(withPlatform(wanted, { platform: 'ps2', monitored: true })[1]).toEqual({
      platform: 'ps2',
      monitored: true,
    });
  });
});
