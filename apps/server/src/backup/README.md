# Backup and restore

ArrHub backs up its database and config file on a schedule, and when asked from **Settings > Backup and restore** or the `arrhub-backup` command. It never touches the media.

## What a backup is

One folder in the backup folder, named by its time in UTC, such as `arrhub-backup-20261221-072233-123`:

| File            | What                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `arrhub.db`     | The database, copied with SQLite's online backup while the server runs, then its secrets sealed     |
| `config.json`   | The config file the server reads, if there is one, with its `adminToken` and `secrets` sealed       |
| `manifest.json` | The server version, the database migrations it has, when and why it was made, and how it was sealed |

A backup is written under a hidden `.partial` name and renamed when complete, so a half-made one is never listed or restored. After each backup, all but the newest _N_ are deleted. Anything else in the folder is left alone.

The default folder is `backups` in the data folder. Put it on another disk so a dead disk doesn't take the backups with it.

## Secrets

The database keeps indexer API keys, the download client password and the AI keys in plain columns, read only through their repositories. The Plex token, the Linear API key and the key that signs notifications are in the settings of their features; `secretSettings` in `secrets.ts` lists those. In the copy, each is replaced:

- **With a passphrase**, by `arrhub-sealed:v1:` and AES-256-GCM of the value. The key comes from the passphrase with scrypt (N = 65536, r = 8, p = 1) and a random salt per backup. The manifest holds the salt and a sealed check value, never the passphrase or the key.
- **Without one**, by nothing. The manifest lists what was left out.

The copy is then vacuumed with `secure_delete` on, so the old values don't stay in its free pages. Only the secrets are sealed: the rest of the library stays readable with any SQLite tool.

The passphrase is never written anywhere. Give it with **Back up now** or at restore time, or set it for the session in Settings. The server holds a session passphrase in memory only, so after a restart scheduled backups leave secrets out until it is set again. Storing a key made from it would let anyone with the data folder open the backups, which is what the passphrase is there to stop.

**Environment variables are not backed up.** `ARRHUB_ADMIN_TOKEN` and the `ARRHUB_SECRET_*` keys, such as those in `/etc/arrhub/arrhub.env`, are only in the environment. Keep a copy of them, and of the passphrase, somewhere safe.

## Restoring

A restore checks the backup first and refuses one made by a newer server, or whose database has a migration this server doesn't have. An older one is fine: the server migrates it when it starts.

With the right passphrase, the secrets come back. With a wrong one, nothing changes. Without one, everything else comes back, and the restore lists the passwords and keys to enter again.

The database can't be swapped under a running server, which holds it open in every feature. So a restore:

1. Copies the database to `restore-pending/arrhub.db` in the data folder, opening its secrets.
2. Replaces the config file at once, keeping the old one as `config.json.before-restore`. The server only reads it at start.
3. Waits for the server to start again. Before it opens the database, it writes the old one's WAL into it, keeps it as `arrhub.db.before-restore`, and moves the restored one into place.

## The command

In a release, run it as the service's user, with the same environment as the service:

```sh
sudo -u arrhub env ARRHUB_DATA_DIR=/var/lib/arrhub /opt/arrhub/node/bin/node /opt/arrhub/app/dist/backup/bin.js list
```

In the repository, `pnpm --filter server backup list`.

| Command                                      | What it does                                                      |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `backup [--to <folder>] [--keep <n>]`        | Backs up now. Safe while the server runs                          |
| `list [--from <folder>]`                     | Lists the backups, newest first, and which can't be restored      |
| `restore <name or folder> [--from <folder>]` | Gets a backup ready. It is swapped in when the server next starts |

The passphrase comes from `ARRHUB_BACKUP_PASSPHRASE`, or the first line of standard input with `--passphrase-stdin`.
