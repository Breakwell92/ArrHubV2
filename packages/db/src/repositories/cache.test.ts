import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';

let database: Database;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00Z'), toFake: ['Date'] });
  database = openMemoryDatabase();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('CacheRepository', () => {
  it('keeps JSON values by namespace and key until they expire', () => {
    const { cache } = database;
    expect(cache.get('tmdb', 'movie/11')).toBeUndefined();
    cache.set('tmdb', 'movie/11', { id: 11, title: 'Star Wars' }, 60);
    cache.set('images', 'movie/11', 'other', 60);
    expect(cache.get('tmdb', 'movie/11')).toEqual({ id: 11, title: 'Star Wars' });
    expect(cache.get('images', 'movie/11')).toBe('other');

    vi.advanceTimersByTime(59_999);
    expect(cache.get('tmdb', 'movie/11')).toBeDefined();
    vi.advanceTimersByTime(1);
    expect(cache.get('tmdb', 'movie/11')).toBeUndefined();
  });

  it('replaces a value and its lifetime', () => {
    const { cache } = database;
    cache.set('tmdb', 'key', 1, 10);
    cache.set('tmdb', 'key', 2, 100);
    vi.advanceTimersByTime(50_000);
    expect(cache.get('tmdb', 'key')).toBe(2);
    cache.delete('tmdb', 'key');
    expect(cache.get('tmdb', 'key')).toBeUndefined();
  });

  it('prunes what has expired', () => {
    const { cache } = database;
    cache.set('tmdb', 'short', true, 10);
    cache.set('tmdb', 'long', true, 1000);
    expect(cache.prune()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(cache.prune()).toBe(1);
    expect(cache.get('tmdb', 'long')).toBe(true);
  });

  it('refuses an entry that would never be read', () => {
    expect(() => {
      database.cache.set('tmdb', 'key', 1, 0);
    }).toThrow(RangeError);
  });
});
