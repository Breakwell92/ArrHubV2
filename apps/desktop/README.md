# @arrhub/desktop

The desktop app: a window onto the server's own web UI, a tray icon, and an installer for the server.

On first run it asks where the server is:

- **Use a server that's already running.** Any address that answers `/api/health`.
- **Install ArrHub on this computer.** It downloads the latest GitHub release of `Breakwell92/ArrHubV2` and checks its SHA-256 against the release's `SHA256SUMS`. On Windows it unpacks the release in its own folder under `userData/server` and runs it with the release's Node while the app is open, as v1 ran its services. On Linux it runs the release's `install.sh` through pkexec, which sets up the systemd service. There is no macOS server build.

Afterwards it offers the web UI's own screens to connect an existing qBittorrent (Settings > Download client) and to import from Radarr, Sonarr and Prowlarr (Settings > Import).

Closing the window keeps the app in the tray. The tray shows the server's state from `/api/health` and `/api/system/status`, and can start and stop a server this app installed. Settings, including the window's size and place, are in `settings.json` in Electron's `userData` folder.

## Run it

```sh
pnpm --filter @arrhub/desktop dev
```

Electron downloads its own binary the first time it runs. Tests never need it: only `main.ts` and `preload.cts` import Electron, and every other module takes its network, files and processes as arguments.

## Package it

```sh
pnpm --filter @arrhub/desktop dist
```

`electron-builder.yml` builds NSIS on Windows, AppImage and deb on Linux, and dmg and zip on macOS. The app updates itself from GitHub releases through electron-updater, only when packaged. `ARRHUB_DESKTOP_UPDATES=off` turns that off.
