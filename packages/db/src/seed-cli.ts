// Creates or updates a development database: pnpm --filter db seed <file>
import { resolve } from 'node:path';
import { migrateDatabase, openDatabase } from './database.js';
import { seedDatabase } from './seed.js';

const [file] = process.argv.slice(2);
if (file) {
  // Relative to where the command was typed, not to this package.
  const path = resolve(process.env.INIT_CWD ?? '.', file);
  const database = openDatabase(path);
  migrateDatabase(database);
  seedDatabase(database);
  console.log(`Seeded ${path} with ${String(database.titles.list().length)} titles`);
  database.close();
} else {
  console.error('Usage: pnpm --filter db seed <file>');
  process.exitCode = 1;
}
