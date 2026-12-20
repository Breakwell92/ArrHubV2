import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Context } from './context.js';

// The same relative path from src and from dist.
const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

/** Applies every migration this database hasn't had yet, whatever order they were merged in. */
export function applyMigrations(db: Context['db'], folder = migrationsFolder): void {
  // SQLite changes a column by rebuilding its table. With foreign keys on, dropping the old table
  // would delete or empty every row that points at it, and a migration can't turn them off itself
  // because it runs in a transaction.
  db.$client.pragma('foreign_keys = OFF');
  try {
    migrate(db, { migrationsFolder: folder });
    const broken = db.$client.pragma('foreign_key_check') as { table: string }[];
    if (broken.length > 0) {
      const tables = [...new Set(broken.map((row) => row.table))].join(', ');
      throw new Error(`The database has rows that point at missing ones, in: ${tables}`);
    }
  } finally {
    db.$client.pragma('foreign_keys = ON');
  }
}
