import type { Reputation } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import { claimLabel, reputationRows } from './reputation';

const entry = (
  kind: Reputation['kind'],
  key: string,
  correct: number,
  wrong: number,
): Reputation => ({
  kind,
  key,
  claim: 'dual_audio',
  correct,
  wrong,
  updatedAt: '2026-12-01T00:00:00.000Z',
});

it('names claims plainly', () => {
  expect(claimLabel('dual_audio')).toBe('Dual audio');
  expect(claimLabel('english')).toBe('English');
});

it('puts the most trusted first, rounds faded counts and names indexers', () => {
  const rows = reputationRows(
    [
      entry('release_group', 'FakeSubs', 2, 9),
      entry('release_group', 'Judas', 40.6, 1.2),
      entry('indexer', 'indexer-6', 120, 14),
      entry('indexer', 'gone', 0, 0),
    ],
    new Map([['indexer-6', 'Nyaa']]),
  );
  expect(rows.map(({ name, held, total, tone }) => [name, held, total, tone])).toEqual([
    ['Judas', 41, 42, 'good'],
    ['Nyaa', 120, 134, 'mixed'],
    ['FakeSubs', 2, 11, 'bad'],
    ['gone', 0, 0, 'mixed'],
  ]);
  expect(rows[3]?.share).toBeUndefined();
});
