import { describe, expect, it } from 'vitest';
import { applyAdded, applyResolved } from './attention-store';
import { aiUnreachable, entry, lowConfidence, nothingMeets } from './fixtures';

describe('applyAdded', () => {
  it('replaces an item asked again in place', () => {
    const refreshed = { ...lowConfidence, message: 'Asked again' };
    const items = applyAdded([nothingMeets, lowConfidence, aiUnreachable], refreshed);
    expect(items.map(({ message }) => message)).toEqual([
      nothingMeets.message,
      'Asked again',
      aiUnreachable.message,
    ]);
  });

  it('puts a new item in by its age, newest first', () => {
    const newer = entry(9, 'approval_required');
    const items = applyAdded([lowConfidence, nothingMeets], newer);
    expect(items.map(({ id }) => id)).toEqual([newer.id, lowConfidence.id, nothingMeets.id]);
  });

  it('drops an item that comes resolved', () => {
    const resolved = { ...lowConfidence, resolved: true, resolvedAt: '2026-12-20T12:00:00.000Z' };
    expect(applyAdded([lowConfidence], resolved)).toEqual([]);
  });
});

describe('applyResolved', () => {
  it('drops the resolved item only', () => {
    expect(applyResolved([nothingMeets, lowConfidence], lowConfidence.id)).toEqual([nothingMeets]);
  });
});
