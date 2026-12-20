import type { IsoDateTime } from '@arrhub/contracts';
import type SqliteDatabase from 'better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

/** What every repository works with. Never exported from the package. */
export interface Context {
  db: BetterSQLite3Database & { $client: SqliteDatabase.Database };
  now: () => IsoDateTime;
  newId: () => string;
}
