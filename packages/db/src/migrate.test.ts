import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

describe("the migration that keeps only a game's IGDB id", () => {
  const sql = readFileSync(
    join(packageRoot, 'migrations', '20261222093301_game_igdb_id_only', 'migration.sql'),
    'utf8',
  );

  it("clears what IGDB said from games, and the addresses of IGDB's covers", () => {
    const database = openMemoryDatabase();
    const game = database.titles.create({
      mediaType: 'game',
      title: 'Starfall Odyssey',
      sortTitle: 'Starfall Odyssey',
      year: 2019,
      releaseDate: '2019-10-15',
      overview: 'Made up.',
      alternativeTitles: ['The Starfall Odyssey'],
      posterUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg',
      externalIds: { igdb: '1942' },
      monitored: false,
      waitForMatch: false,
      rootFolder: '/srv/games',
    });
    const other = database.titles.create(film);
    database.cache.set(
      'images',
      'a',
      { url: 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg' },
      60,
    );
    database.cache.set('images', 'b', { url: 'https://image.tmdb.org/t/p/w500/b.jpg' }, 60);
    const { db } = contextOf(database);
    for (const statement of sql.split('--> statement-breakpoint')) db.$client.exec(statement);

    expect(database.titles.get(game.id)).toEqual({
      id: game.id,
      mediaType: 'game',
      title: 'IGDB game 1942',
      alternativeTitles: [],
      externalIds: { igdb: '1942' },
      monitored: false,
      waitForMatch: false,
      rootFolder: '/srv/games',
      createdAt: game.createdAt,
      updatedAt: game.updatedAt,
    });
    expect(database.titles.get(other.id)).toEqual(other);
    expect(database.cache.get('images', 'a')).toBeUndefined();
    expect(database.cache.get('images', 'b')).toBeDefined();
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
