import { randomUUID } from 'node:crypto';
import SqliteDatabase from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { Context } from './context.js';
import { applyMigrations } from './migrate.js';
import { createRepositories } from './repositories/index.js';
import type { Repositories } from './repositories/index.js';

export interface Database extends Repositories {
  /**
   * Runs repository calls as one transaction: all of them are saved, or none if `work` throws.
   * The work must be synchronous. Transactions can be nested.
   */
  transaction<Result>(work: () => Result extends PromiseLike<unknown> ? never : Result): Result;
  /** Writes a consistent copy to a file while the database stays in use. */
  backup(path: string): Promise<void>;
  close(): void;
}

const contexts = new WeakMap<Database, Context>();

/** For this package only: the connection behind a database. */
export function contextOf(database: Database): Context {
  const context = contexts.get(database);
  if (!context) throw new Error('Not a database opened by openDatabase');
  return context;
}

/** Opens a database file, creating it if needed. Run `migrateDatabase` before using it. */
export function openDatabase(path: string): Database {
  const client = new SqliteDatabase(path);
  client.pragma('journal_mode = WAL');
  // Safe with WAL: a power cut can lose the last commits, but never corrupts the file.
  client.pragma('synchronous = NORMAL');
  client.pragma('foreign_keys = ON');
  client.pragma('busy_timeout = 5000');

  const context: Context = {
    db: drizzle({ client }),
    now: () => new Date().toISOString(),
    newId: randomUUID,
  };
  const database: Database = {
    ...createRepositories(context),
    // Takes the write lock at the start, so a read can't go stale before the write that follows it.
    transaction: (work) => client.transaction(work).immediate(),
    backup: async (destination) => {
      await client.backup(destination);
    },
    close: () => {
      client.close();
    },
  };
  contexts.set(database, context);
  return database;
}

/** Creates or updates the tables. Safe to call at every start. */
export function migrateDatabase(database: Database): void {
  applyMigrations(contextOf(database).db);
}

/** A migrated database that lives in memory, for tests. */
export function openMemoryDatabase(): Database {
  const database = openDatabase(':memory:');
  migrateDatabase(database);
  return database;
}
