import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageStore } from './image-store.js';

let folder: string;
beforeEach(() => {
  folder = join(mkdtempSync(join(tmpdir(), 'arrhub-store-')), 'images');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(join(folder, '..'), { recursive: true, force: true });
});

const jpeg = (size: number) => ({ type: 'image/jpeg' as const, bytes: Buffer.alloc(size, 7) });
const day = 24 * 60 * 60 * 1000;

describe('ImageStore', () => {
  it('keeps images, dropping those used longest ago when it is full', async () => {
    const store = new ImageStore(folder, { maxBytes: 10, maxAgeMs: day });
    await store.write('a', jpeg(4));
    await store.write('b', jpeg(4));
    expect(await store.read('a')).toEqual(jpeg(4));
    await store.write('c', jpeg(4));
    expect(await store.read('b')).toBeUndefined();
    expect(readdirSync(folder).sort()).toEqual(['a.jpg', 'c.jpg']);
  });

  it('finds what is on disk after a restart, and clears half-written files', async () => {
    await new ImageStore(folder, { maxBytes: 100, maxAgeMs: day }).write('a', jpeg(4));
    writeFileSync(join(folder, 'cut-short.tmp'), 'x');
    writeFileSync(join(folder, 'notes.txt'), 'x');
    const store = new ImageStore(folder, { maxBytes: 100, maxAgeMs: day });
    expect(await store.read('a')).toEqual(jpeg(4));
    expect(readdirSync(folder).sort()).toEqual(['a.jpg', 'notes.txt']);
  });

  it('lets an old image go, to be fetched again', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00Z'), toFake: ['Date'] });
    const store = new ImageStore(folder, { maxBytes: 100, maxAgeMs: day });
    await store.write('a', jpeg(4));
    vi.setSystemTime(new Date('2026-12-21T12:00:01Z'));
    expect(await store.read('a')).toBeUndefined();
    expect(readdirSync(folder)).toEqual([]);
  });

  it('prunes every image older than its age, unread or not', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00Z'), toFake: ['Date'] });
    const store = new ImageStore(folder, { maxBytes: 100, maxAgeMs: day });
    await store.write('old', jpeg(4));
    vi.setSystemTime(new Date('2026-12-21T06:00:00Z'));
    await store.write('new', jpeg(4));
    vi.setSystemTime(new Date('2026-12-21T12:00:01Z'));
    expect(await store.prune()).toBe(1);
    expect(readdirSync(folder)).toEqual(['new.jpg']);
    expect(await store.prune()).toBe(0);
  });
});
