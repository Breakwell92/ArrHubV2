import { describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';

describe('ReputationRepository', () => {
  it('counts outcomes per release group and per indexer', () => {
    const { reputation } = openMemoryDatabase();
    expect(reputation.get('release_group', 'GRP')).toBeUndefined();
    reputation.record('release_group', 'GRP', 'correct');
    reputation.record('release_group', 'GRP', 'correct');
    const group = reputation.record('release_group', 'GRP', 'wrong');
    const indexer = reputation.record('indexer', 'GRP', 'wrong');
    expect(group).toMatchObject({ kind: 'release_group', key: 'GRP', correct: 2, wrong: 1 });
    expect(indexer).toMatchObject({ kind: 'indexer', key: 'GRP', correct: 0, wrong: 1 });
    expect(reputation.get('release_group', 'GRP')).toEqual(group);
    expect(reputation.list()).toEqual([indexer, group]);
  });
});
