# @arrhub/db

One SQLite database for everything, reached only through repositories.

```ts
const database = openDatabase('/data/arrhub.db');
migrateDatabase(database);

const films = database.titles.list({ mediaType: 'film', monitored: true });

database.transaction(() => {
  const grab = database.grabs.create({ ... });
  database.history.add({ type: 'grabbed', grabId: grab.id, ... });
});
```

Every call is synchronous. In tests, `openMemoryDatabase()` gives a migrated database in memory.

- **Reading:** `get` and `find` return `undefined` when there is nothing. What comes back is a validated domain object from `@arrhub/contracts`.
- **Updating:** leave a field out to keep it, or pass `null` to clear it.
- **Secrets** come back only from `indexers.getApiKey`, `downloadClient.getPassword` and `ai.getApiKey`. Never put one in `settings`.
- **Cached answers** from outside services go in `cache.set(namespace, key, value, ttlSeconds)`, and `cache.get` returns them until they expire. The server's `cache.prune` job deletes expired ones. Never put a secret in a key or a value.
- **Settings** for a new feature need no migration: `settings.get(key, schema)` and `settings.set(key, value)` store any JSON value.

`pnpm --filter db seed dev.db` creates a development database with a few films, series and anime.

## Adding a migration

1. Change the table in `src/schema`.
2. Run `pnpm --filter db generate --name what_changed`. Read the SQL it writes.
3. Run `pnpm format`, then commit the whole new folder in `migrations`, `snapshot.json` included.

For a change to data rather than tables, add `--custom` and write the SQL yourself.

### When two branches each add one

Each migration is its own folder, named by the time it was made, and no file lists them all. So two branches merge without a conflict, and nothing needs regenerating. A database applies every migration it hasn't had yet, even one older than its latest.

The exception is two branches that change the same thing, such as adding the same column. The tests then fail after the merge, and `pnpm --filter db exec drizzle-kit check` names the two migrations. Delete the one that isn't on `main` yet and generate it again. Never edit or delete one that is on `main`.

A test also fails when the schema and the migrations don't match.

## Deleting

| When this is deleted | These go too                                                                                                                                           | These stay, without the link                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Title                | External ids, seasons, episodes, file records, shortlists, picks, grabs, download items, history, Needs attention items, music album and track details | Releases, blocklist                         |
| Season               |                                                                                                                                                        | Releases, and its episodes                  |
| Episode              | Its link to a file                                                                                                                                     | The file record                             |
| Indexer              | Its health, Needs attention items about it                                                                                                             | Releases and blocklist, which keep its id   |
| Quality profile      | Refused while a title uses it                                                                                                                          |                                             |
| Release              | Refused while a pick, grab or download item uses it                                                                                                    | File records, history, attention, blocklist |
| Grab                 | Download items                                                                                                                                         | History                                     |
| Shortlist            |                                                                                                                                                        | Picks, Needs attention items                |
| Device               | Its tokens                                                                                                                                             |                                             |
| Music artist         |                                                                                                                                                        | Their albums                                |

## Why these libraries

- **better-sqlite3** rather than Node's own `node:sqlite`, which is still marked as in development in Node 22 and prints a warning at every start. Since version 13, better-sqlite3 ships ready-built binaries for Linux, Windows and macOS inside the package and uses Node-API, so there is no install script or compiler, and Electron can load the same file. The Linux binary needs glibc 2.34 (Debian 12, Ubuntu 22.04) or musl.
- **Drizzle 1.0**, though still a release candidate, pinned to an exact version. The 0.x migrator keeps one shared journal file that conflicts whenever two branches add a migration, and it silently skips a migration that is older than the last one applied.
