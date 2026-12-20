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
});
