import type { Grab, GrabId, ReleasePick, ReleasePickId } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { queuePick } from './queue-pick.js';

const grabId = '00000000-0000-4000-8000-000000000001' as GrabId;
const pickId = '00000000-0000-4000-8000-000000000002' as ReleasePickId;
const pick = {
  id: pickId,
  pickedBy: 'ai',
  reason: '1080p WEB, 4.2 GB, 140 seeders',
} as ReleasePick;

const store = (grab: Partial<Grab> | undefined, picks = true) => ({
  grabs: {
    get: () => grab as Grab | undefined,
    list: () => [],
    update: () => undefined,
  },
  ...(picks && { picks: { get: (id: ReleasePickId) => (id === pickId ? pick : undefined) } }),
});

describe('queuePick', () => {
  it("gives who picked the grab's release and why", () => {
    expect(queuePick(store({ releasePickId: pickId }), { grabId })).toEqual({
      pick: { pickedBy: 'ai', reason: '1080p WEB, 4.2 GB, 140 seeders' },
    });
  });

  it('gives nothing when the grab, its pick or the store of picks is missing', () => {
    expect(queuePick(store(undefined), { grabId })).toEqual({});
    expect(queuePick(store({}), { grabId })).toEqual({});
    expect(queuePick(store({ releasePickId: pickId }, false), { grabId })).toEqual({});
  });
});
