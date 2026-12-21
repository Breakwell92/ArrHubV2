import { describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';

describe('ReputationRepository', () => {
  it('counts outcomes per release group and per indexer', () => {
    const { reputation } = openMemoryDatabase();
    expect(reputation.get('release_group', 'GRP', 'dual_audio')).toBeUndefined();
    reputation.record({ kind: 'release_group', key: 'GRP', claim: 'dual_audio' }, 'correct');
    reputation.record({ kind: 'release_group', key: 'GRP', claim: 'dual_audio' }, 'correct');
    const group = reputation.record(
      { kind: 'release_group', key: 'GRP', claim: 'dual_audio' },
      'wrong',
    );
    const dubbed = { kind: 'release_group', key: 'GRP', claim: 'dubbed' } as const;
    expect(reputation.record(dubbed, 'correct')).toMatchObject({ correct: 1, wrong: 0 });
    const indexer = reputation.record(
      { kind: 'indexer', key: 'GRP', claim: 'dual_audio' },
      'wrong',
    );
    expect(group).toMatchObject({ kind: 'release_group', key: 'GRP', correct: 2, wrong: 1 });
    expect(indexer).toMatchObject({ kind: 'indexer', key: 'GRP', correct: 0, wrong: 1 });
    expect(reputation.get('release_group', 'GRP', 'dual_audio')).toEqual(group);
    expect(reputation.list()).toMatchObject([indexer, group, dubbed]);
  });

  it('saves counts as given, over what was there', () => {
    const { reputation } = openMemoryDatabase();
    const entry = {
      kind: 'indexer',
      key: 'nyaa',
      claim: 'dual_audio',
      correct: 2.5,
      wrong: 0.25,
      updatedAt: '2026-12-01T00:00:00.000Z',
    } as const;
    expect(reputation.save(entry)).toEqual(entry);
    const later = { ...entry, correct: 1.75, updatedAt: '2026-12-02T00:00:00.000Z' };
    expect(reputation.save(later)).toEqual(later);
    expect(reputation.list()).toEqual([later]);
  });
});
