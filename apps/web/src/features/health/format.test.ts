import type { IndexerHealthEntry } from '@arrhub/contracts';
import { expect, it } from 'vitest';
import {
  backoffEnds,
  formatMs,
  formatRate,
  indexerState,
  indexerStats,
  thresholdGb,
} from './format';

const now = Date.parse('2026-12-21T12:00:00Z');
const entry = (changes: Partial<IndexerHealthEntry> = {}): IndexerHealthEntry => ({
  indexerId: 'indexer-1' as IndexerHealthEntry['indexerId'],
  name: 'Nyaa',
  enabled: true,
  status: 'healthy',
  consecutiveFailures: 0,
  attempts: 20,
  successRate: 0.95,
  averageResponseMs: 720,
  ...changes,
});

it('writes rates, times and the threshold the way people read them', () => {
  expect(formatRate(0.954)).toBe('95%');
  expect(formatMs(720)).toBe('720 ms');
  expect(formatMs(1440)).toBe('1.4 s');
  expect(thresholdGb(20 * 1024 ** 3)).toBe(20);
  expect(thresholdGb(0)).toBe(0);
});

it('counts a backoff only while it lasts', () => {
  const failing = { status: 'failing' as const, consecutiveFailures: 4 };
  const later = entry({ ...failing, backedOffUntil: '2026-12-21T12:15:00Z' });
  expect(backoffEnds(later, now)).toBe('2026-12-21T12:15:00Z');
  expect(indexerState(later, now)).toEqual({ tone: 'bad', label: 'Backed off' });
  const ended = entry({ ...failing, backedOffUntil: '2026-12-21T11:15:00Z' });
  expect(backoffEnds(ended, now)).toBeUndefined();
  expect(indexerState(ended, now).label).toBe('Failing');
});

it('names each state, with an indexer that is off before anything else', () => {
  expect(indexerState(entry(), now).label).toBe('Healthy');
  expect(indexerState(entry({ status: 'unknown' }), now).label).toBe('Not tried yet');
  expect(indexerState(entry({ enabled: false, status: 'failing' }), now).label).toBe('Off');
});

it('sums up the recent attempts', () => {
  expect(indexerStats(entry())).toBe('95% of 20 succeeded · 720 ms on average');
  expect(indexerStats(entry({ attempts: 0, successRate: undefined }))).toBe(
    'No searches or tests since ArrHub started',
  );
});
