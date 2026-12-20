import { describe, expect, it } from 'vitest';
import { preferAnimeIndexers } from './indexers.js';

describe('preferAnimeIndexers', () => {
  it('puts Nyaa then nekoBT first, then the rest by priority', () => {
    const indexers = [
      { name: 'Torznab', priority: 1 },
      { name: 'nekoBT', definitionId: 'nekobt', priority: 50 },
      { name: 'Other', definitionId: 'other', priority: 10 },
      { name: 'Nyaa', definitionId: 'nyaasi', priority: 25 },
    ];
    expect(preferAnimeIndexers(indexers).map(({ name }) => name)).toEqual([
      'Nyaa',
      'nekoBT',
      'Torznab',
      'Other',
    ]);
  });
});
