import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contextOf, migrateDatabase, openDatabase, openMemoryDatabase } from './database.js';
import { applyMigrations } from './migrate.js';
import { film } from './testing/fixtures.js';

const packageRoot = join(import.meta.dirname, '..');
const drizzleKit = join(packageRoot, 'node_modules', 'drizzle-kit', 'bin.js');

describe('the migrations', () => {
  it('have timestamped names', () => {
    for (const name of readdirSync(join(packageRoot, 'migrations'))) {
      expect(name).toMatch(/^\d{14}_[a-z0-9_]+$/);
    }
  });

  it('match the schema', { timeout: 60_000 }, () => {
    // --explain is a dry run. A failure means the schema changed without `pnpm generate`.
    const output = execFileSync(
      process.execPath,
      [drizzleKit, 'generate', '--explain', '--output', 'json'],
      { cwd: packageRoot, encoding: 'utf8' },
    );
    expect(output).toContain('"status":"no_changes"');
  });

  it('can be applied again without losing anything', () => {
    const database = openMemoryDatabase();
    const title = database.titles.create(film);
    migrateDatabase(database);
    expect(database.titles.list()).toEqual([title]);
  });
});

describe('applyMigrations', () => {
  let folder: string;
  const addMigration = (name: string, sql: string) => {
    mkdirSync(join(folder, name));
    writeFileSync(join(folder, name, 'migration.sql'), sql);
  };
  const openEmpty = () => contextOf(openDatabase(':memory:')).db;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'arrhub-migrations-'));
    addMigration(
      '20260101000000_first',
      `create table parent (id integer primary key, name text);
--> statement-breakpoint
create table child (parent_id integer not null references parent(id) on delete cascade);`,
    );
  });
  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  it('applies a migration merged after a newer one', () => {
    const db = openEmpty();
    addMigration('20260103000000_newer', 'create table newer (id integer);');
    applyMigrations(db, folder);
    addMigration('20260102000000_older', 'create table older (id integer);');
    applyMigrations(db, folder);
    expect(db.$client.prepare('select * from older').all()).toEqual([]);
  });

  it('keeps child rows when a parent table is rebuilt', () => {
    const db = openEmpty();
    applyMigrations(db, folder);
    db.$client.exec("insert into parent values (1, 'a'); insert into child values (1);");
    addMigration(
      '20260102000000_rebuild',
      `create table new_parent (id integer primary key, name text not null);
--> statement-breakpoint
insert into new_parent select id, name from parent;
--> statement-breakpoint
drop table parent;
--> statement-breakpoint
alter table new_parent rename to parent;`,
    );
    applyMigrations(db, folder);
    expect(db.$client.prepare('select * from child').all()).toEqual([{ parent_id: 1 }]);
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('reports rows that a migration left pointing at nothing', () => {
    const db = openEmpty();
    addMigration('20260102000000_bad', 'insert into child values (42);');
    expect(() => {
      applyMigrations(db, folder);
    }).toThrow('missing ones, in: child');
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('undoes a migration that fails halfway', () => {
    const db = openEmpty();
    addMigration(
      '20260102000000_fails',
      'create table half (id integer);\n--> statement-breakpoint\ninsert into nowhere values (1);',
    );
    expect(() => {
      applyMigrations(db, folder);
    }).toThrow();
    expect(db.$client.prepare("select name from sqlite_master where name = 'half'").all()).toEqual(
      [],
    );
  });
});
