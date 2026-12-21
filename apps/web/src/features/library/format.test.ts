import { describe, expect, it } from 'vitest';
import { today } from './format';

describe('today', () => {
  it('is the local day, not the UTC one', () => {
    // 23:30 local time is still the same local day, whatever the offset from UTC.
    const lateEvening = new Date(2025, 2, 14, 23, 30);
    expect(today(lateEvening)).toBe('2025-03-14');
    const earlyMorning = new Date(2025, 2, 15, 0, 30);
    expect(today(earlyMorning)).toBe('2025-03-15');
  });
});
