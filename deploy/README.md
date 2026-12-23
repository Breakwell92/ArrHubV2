# Running ArrHub on a server

A release is one folder: the server, the web UI and Node 22. The Linux one installs as a systemd service that runs on its own, with no desktop session.

It is a separate install. It listens on port 4848, keeps its data in `/var/lib/arrhub`, and only uses qBittorrent categories that start with `arrhub-`. It never reads or writes Radarr's, Sonarr's or Prowlarr's folders or settings, and the service can't see their usual folders at all.

## Install on Linux

1. Download `arrhub-<version>-linux-x64.tar.gz` from the repository's GitHub releases, and check it against the release's `SHA256SUMS` (`sha256sum -c --ignore-missing SHA256SUMS`). A **Release** run started by hand keeps it as an artifact of the run instead. Or build it, see below.
2. Install ffmpeg, which also gives ffprobe: `sudo apt install ffmpeg`.
3. Unpack it and read the script before you run it:

   ```sh
   tar -xzf arrhub-<version>-linux-x64.tar.gz
   cd arrhub-<version>-linux-x64
   less install.sh
   sudo ./install.sh --media /srv/arrhub-test/films --media /srv/arrhub-test/series
   ```

4. Open `http://<server>:4848`.
5. To reach it from anywhere, with https so the phone app installs, see [tailscale.md](tailscale.md). To let family in without Tailscale, see [family.md](family.md).

`--media` names a folder ArrHub may read and write media in. Use test folders, not your real library, while this is a test install. The service runs as the user `arrhub`, so that user needs write access to them. If a group already owns them, add `--group <name>`.

The installer checks that `arrhub` can write to each `--media` folder. A folder it can't write to that is empty, such as one just made with `sudo mkdir`, is given to `arrhub`: that folder only, not what is inside. A folder that already holds files is never changed, as it may be another app's library. The install stops instead, and says which `--group` to add or that the folder's permissions need fixing. If an import still fails with "ArrHub can't write to ...", fix that folder's permissions the same way. Other options: `--port`, and `--protect <folder>` for another folder the service must never see, such as a Docker app's config folder. `./install.sh --help` lists them.

Run `install.sh` again to change the options. Give every option again each time. It keeps the data.

### Library folders

`--media` only says where ArrHub may write. Each media type also needs a library folder, the one its downloads are imported into. They are under **Settings > Media folders**, and each must be inside a `--media` folder.

When film, series or anime has no library folder, ArrHub looks for one each time it starts, and saves what it finds:

- A `--media` folder whose own name says the type, such as `--media /srv/media/movies`.
- Otherwise a folder directly inside a `--media` folder, such as `/srv/media/Movies` for `--media /srv/media`. It looks one level down and nowhere else.

The names it knows, in any case: `Films`, `Movies`, `Film` or `Movie` for film; `TV`, `Series`, `Shows` or `TV Shows` for series; `Anime` for anime. If two folders could be the same type, it chooses neither. The log says what it chose and what it left.

A type that still has no folder shows in **Needs attention** until you choose one in **Settings > Media folders**. Until then its titles can be added, but their downloads are not imported. A folder you save is never replaced, so change it there too.

### Hard links

ArrHub puts a finished download into the library as a hard link, so it takes no extra space and the torrent keeps seeding. A hard link only works inside one mount. The service mounts each `--media` folder on its own, so a library folder given as its own `--media` is a separate mount from the download folder even on the same disk, and every import becomes a full copy.

When the download folder and the library folders are on one disk, give one `--media` folder that holds all of them. For downloads in `/mnt/Backups/Downloads` and the library in `/mnt/Backups/Movies` and `/mnt/Backups/TV Shows`:

```sh
sudo ./install.sh --media /mnt/Backups --group dan
```

The library folders are then found inside it, as above. The `arrhub` user needs write access to that folder (`sudo chmod g+w /mnt/Backups` with `--group dan`), and can write anywhere inside it, so keep other files out of it or protect them. Folders with spaces in their names are fine.

ArrHub checks this on start and every 10 minutes. While a download folder and a library folder are on different mounts, **Needs attention** says so, with the folder to give, and the item goes once they share one.

## Run qBittorrent as its own service

ArrHub v1's desktop app starts qBittorrent itself, so quitting the app stops every download and every seeding torrent. `qbittorrent.sh` runs the same qBittorrent profile as a systemd service with `qbittorrent-nox` instead, so it runs with no desktop session. Torrents, categories, save paths and Web UI settings carry over, because it uses the profile as it is.

1. Install it: `sudo apt install qbittorrent-nox`. Use the same version as the qBittorrent that made the profile, or a newer one.
2. Quit ArrHub v1, so its qBittorrent stops and saves its torrents. The script refuses to go on while a qBittorrent is using the profile or the Web UI port, and never stops one itself.
3. Check it first, then run it:

   ```sh
   ./qbittorrent.sh --user dan --profile /home/dan/.config/ArrHub/service-data/qbittorrent --dry-run
   sudo ./qbittorrent.sh --user dan --profile /home/dan/.config/ArrHub/service-data/qbittorrent
   ```

`--profile` is the folder qBittorrent was started with, the one that holds `qBittorrent/config`. `--user` must own it. The Web UI port is the profile's own unless `--port` is given. New downloads are made writable by the owner's group, so ArrHub can hard-link them when its service user is in that group (`install.sh --group dan`).

To undo it, and let the desktop app start qBittorrent again: `sudo systemctl disable --now qbittorrent-nox`, then `sudo rm /etc/systemd/system/qbittorrent-nox.service` and `sudo systemctl daemon-reload`. Start the v1 app only once the service has stopped, so two never share the profile.

### Order for replacing Radarr, Sonarr and Prowlarr

1. Copy the old apps' data folders somewhere safe.
2. Move qBittorrent to its own service, as above.
3. In ArrHub, run the import from Radarr, Sonarr and Prowlarr as a dry run, check the counts, then import with existing files recorded in place. Add folders the old apps didn't know from the library import.
4. Stop Radarr, Sonarr and Prowlarr, then turn on monitoring in ArrHub. Keep the old apps installed until you're sure.

To go back, stop ArrHub and start the old apps. ArrHub never moves or renames files that were already there, so a refresh in Radarr and Sonarr picks up anything it added in between.

## What goes where

| Path                                 | What                                                          |
| ------------------------------------ | ------------------------------------------------------------- |
| `/opt/arrhub`                        | The program. Replaced on each update                          |
| `/var/lib/arrhub`                    | The database, `logs`, `backups` and an optional `config.json` |
| `/etc/arrhub/arrhub.env`             | The admin token and keys for outside services. Root only      |
| `/etc/systemd/system/arrhub.service` | The service                                                   |
| `/var/lib/arrhub-update`             | How the last update from the app went, if that is turned on   |

Without a token, anyone who can reach the port can use ArrHub. That suits a server reached at home or over Tailscale. To turn sign-in on, set `ARRHUB_ADMIN_TOKEN` in `/etc/arrhub/arrhub.env` and restart. The other settings are listed in `apps/server/README.md` in the repository. Among them, `ARRHUB_DEFAULT_INDEXERS=false` starts a new install with no indexers, and `ARRHUB_TMDB_URL`, `ARRHUB_TMDB_IMAGE_URL` and `ARRHUB_ANILIST_URL` point ArrHub at fakes for testing. Leave those unset on a real install.

## Check, logs, stop

```sh
/opt/arrhub/node/bin/node /opt/arrhub/check.js   # Node, ffmpeg, ffprobe, and that it answers
journalctl -u arrhub -f                         # follow the log
sudo systemctl restart arrhub                   # or stop, start, status
```

The same log is also in `/var/lib/arrhub/logs`.

## Update from the app

An admin can update ArrHub in **Settings > Updates**. Turn it on once, on the server:

```sh
sudo /opt/arrhub/updates.sh
```

ArrHub looks for a new release on GitHub every 6 hours, and tells admins when there is one. Only a published release counts, so commits on `main` don't show up until a `v*` tag is pushed.

ArrHub still runs without root and can't replace itself. The button touches a file that systemd watches, which starts `arrhub-update.service`. That runs `/opt/arrhub/update-latest.js` as root, which takes no instructions from ArrHub. It downloads the latest release of this repository, checks it against the release's `SHA256SUMS`, refuses anything that isn't newer than what is installed, and runs that release's `update.sh`. The checksum comes from the same release, so it shows a broken download, not a stolen GitHub account: whoever can publish a release here can update your server.

`journalctl -u arrhub-update` shows how it went. `sudo /opt/arrhub/updates.sh --remove` turns it off. A release whose notes say to run `install.sh` still needs that by hand.

## Update by hand

Unpack the new release and run its update script:

```sh
tar -xzf arrhub-<new version>-linux-x64.tar.gz
cd arrhub-<new version>-linux-x64
sudo ./update.sh
```

It stops the service, copies the database to `/var/lib/arrhub/backups/<time>`, replaces `/opt/arrhub` and starts it again. If the new version doesn't answer within two minutes, it puts the old program and that copy of the database back. The data, the token and the service's options are kept. Delete old backups when you no longer need them. If the new release's notes change the service file, run its `install.sh` instead, with your options.

## Remove

```sh
sudo /opt/arrhub/updates.sh --remove   # if you turned on updating from the app
sudo systemctl disable --now arrhub
sudo rm /etc/systemd/system/arrhub.service
sudo systemctl daemon-reload
sudo rm -rf /opt/arrhub /etc/arrhub
sudo rm -rf /var/lib/arrhub   # deletes the database, logs and backups
sudo userdel arrhub
```

## Run it on Windows

The same build runs on Windows for testing. Build it with `--target win-x64` to include Node, or use any Node 22.

```powershell
$env:ARRHUB_DATA_DIR = "C:\ArrHub-test"
$env:ARRHUB_PORT = "4849"
node\node.exe server.js
```

Stop it with Ctrl+C. Without `ARRHUB_DATA_DIR` it keeps its data in `%LOCALAPPDATA%\ArrHub`. `node check.js http://127.0.0.1:4849` checks it.

## Build a release

The **Release** workflow in GitHub Actions runs when a `v*` tag is pushed, or from **Run workflow**. It builds:

- the server tarballs for `linux-x64` and `win-x64`, each on its own system, since better-sqlite3's binary is fetched for the system that installs it, and each smoke-tested;
- the desktop app's installers: Windows NSIS, Linux AppImage and deb, with the `latest.yml` and `latest-linux.yml` files its auto-update reads;
- a `SHA256SUMS` file listing the tarballs. The desktop app installs a tarball only when this lists it.

A tag publishes them all as one GitHub release named after it. A run by hand only keeps them as artifacts. The desktop app reads releases without signing in to GitHub, so it can only install and update from a public repository's releases. To tag a release:

```sh
git tag v0.3.0 && git push origin v0.3.0
```

To build a tarball yourself, from the repository root:

```sh
pnpm install
pnpm -w build
node deploy/build.js --target linux-x64 --tarball --smoke
```

The folder and tarball are in `dist/release`. `--target` downloads the pinned Node and checks it against nodejs.org's `SHASUMS256.txt`. Leave it out to use your own Node 22. `--smoke` starts the build on a free port and checks that it answers and serves the web UI. It uses the build's own Node when the target matches this computer, and the Node running the script otherwise. If pnpm isn't on your PATH, set `PNPM`, for example `PNPM="npx -y pnpm@12.30.1"`.
