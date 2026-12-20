import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contextOf, migrateDatabase, openDatabase, openMemoryDatabase } from './database.js';
import type { Database } from './database.js';
import { film, series } from './testing/fixtures.js';

describe('openDatabase', () => {
  let folder: string;
  let open: Database[];
  const openFile = (name = 'arrhub.db') => {
    const database = openDatabase(join(folder, name));
    open.push(database);
    return database;
  };

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'arrhub-db-'));
    open = [];
  });
  afterEach(() => {
    for (const database of open) database.close();
    rmSync(folder, { recursive: true });
  });

  it('sets up every connection', () => {
    for (const database of [openFile(), openFile()]) {
      const { $client } = contextOf(database).db;
      const pragma = (name: string) => $client.pragma(name, { simple: true });
      expect(pragma('journal_mode')).toBe('wal');
      expect(pragma('synchronous')).toBe(1);
      expect(pragma('foreign_keys')).toBe(1);
      expect(pragma('busy_timeout')).toBe(5000);
    }
  });

  it('keeps data between runs', () => {
    const first = openFile();
    migrateDatabase(first);
    const title = first.titles.create(film);
    first.close();
    const second = openFile();
    migrateDatabase(second);
    expect(second.titles.get(title.id)).toEqual(title);
  });

  it('backs up while in use', async () => {
    const database = openFile();
    migrateDatabase(database);
    const title = database.titles.create(film);
    await database.backup(join(folder, 'backup.db'));
    expect(openFile('backup.db').titles.list()).toEqual([title]);
  });
});

describe('transaction', () => {
  it('saves everything and returns the result', () => {
    const database = openMemoryDatabase();
    const ids = database.transaction(() => [
      database.titles.create(film).id,
      database.titles.create(series).id,
    ]);
    expect(
      database.titles
        .list()
        .map((title) => title.id)
        .sort(),
    ).toEqual(ids.sort());
  });

  it('saves nothing when the work throws', () => {
    const database = openMemoryDatabase();
    expect(() =>
      database.transaction(() => {
        database.titles.create(film);
        database.settings.set('example', 1);
        throw new Error('stop');
      }),
    ).toThrow('stop');
    expect(database.titles.list()).toEqual([]);
    expect(contextOf(database).db.$client.inTransaction).toBe(false);
  });

  it('undoes only the inner transaction when its error is caught', () => {
    const database = openMemoryDatabase();
    database.transaction(() => {
      database.titles.create(film);
      expect(() =>
        database.transaction(() => {
          database.titles.create(series);
          throw new Error('inner');
        }),
      ).toThrow('inner');
    });
    expect(database.titles.list().map((title) => title.title)).toEqual(['The Matrix']);
  });

  it('refuses asynchronous work', () => {
    const database = openMemoryDatabase();
    expect(() =>
      // @ts-expect-error: the types refuse it too
      database.transaction(() => {
        database.titles.create(film);
        return Promise.resolve();
      }),
    ).toThrow(TypeError);
    expect(database.titles.list()).toEqual([]);
  });
});
