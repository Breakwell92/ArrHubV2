import type { MetadataResult } from '@arrhub/contracts';
import { CandidateHandleSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { CandidateStore } from './candidates.js';

const result = (tmdb: string): MetadataResult & { mediaType: 'film' } => ({
  mediaType: 'film',
  title: 'Heat',
  year: 1995,
  externalIds: { tmdb },
});

describe('CandidateStore', () => {
  it('gives each result an opaque handle that says nothing of the title', () => {
    const store = new CandidateStore();
    const first = store.add(result('949'));
    const again = store.add(result('949'));
    expect(CandidateHandleSchema.parse(first.handle)).toBe(first.handle);
    expect(first.handle).not.toBe(again.handle);
    expect(first.handle).not.toContain('949');
    expect(store.get(first.handle)?.result.externalIds).toEqual({ tmdb: '949' });
    expect(store.get('cand_nosuchhandlenosuchhandle')).toBeUndefined();
  });

  it('forgets a handle once it expires', () => {
    let now = 1_000;
    const store = new CandidateStore({ now: () => now, ttlMs: 100 });
    const { handle, expiresAt } = store.add(result('1'));
    expect(expiresAt).toBe(1_100);
    now = 1_099;
    expect(store.get(handle)).toBeDefined();
    now = 1_100;
    expect(store.get(handle)).toBeUndefined();
    // Expired ones are swept as new ones come.
    const later = store.add(result('2'));
    now = 1_300;
    store.add(result('3'));
    expect(store.get(later.handle)).toBeUndefined();
    expect(store.size).toBe(1);
  });

  it('keeps at most so many, dropping the oldest', () => {
    const store = new CandidateStore({ max: 2 });
    const [a, b, c] = ['1', '2', '3'].map((id) => store.add(result(id)));
    expect(store.get(a?.handle ?? '')).toBeUndefined();
    expect(store.get(b?.handle ?? '')).toBeDefined();
    expect(store.get(c?.handle ?? '')).toBeDefined();
  });
});
