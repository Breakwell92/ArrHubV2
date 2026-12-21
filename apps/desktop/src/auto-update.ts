// Updates the desktop app itself from GitHub releases, through electron-updater. Ported from v1's
// electron/main/autoUpdate.ts. Off unless the app is packaged: electron-updater needs the
// app-update.yml that electron-builder writes into a packaged app.
//
// Unlike v1, an update downloads by itself and installs when the app quits; the tray offers
// "Restart to update" once it is ready. The tray is this app's only screen, so there is nowhere
// to ask first.

/** The part of electron-updater's AppUpdater this uses. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(): void;
}

export interface AutoUpdateDeps {
  updater: () => Updater;
  isPackaged: boolean;
  env: NodeJS.ProcessEnv;
  /** Called with the new version once it is downloaded. */
  onReady: (version: string) => void;
  log: (message: string) => void;
  schedule?: (check: () => void, everyMs: number, firstAfterMs: number) => () => void;
}

export const checkEveryMs = 6 * 60 * 60_000;

const defaultSchedule = (check: () => void, everyMs: number, firstAfterMs: number) => {
  const first = setTimeout(check, firstAfterMs);
  const repeat = setInterval(check, everyMs);
  return () => {
    clearTimeout(first);
    clearInterval(repeat);
  };
};

export interface AutoUpdate {
  enabled: boolean;
  /** Why it is off. */
  reason?: string;
  install(): void;
  stop(): void;
}

export const startAutoUpdate = (deps: AutoUpdateDeps): AutoUpdate => {
  const off = (reason: string): AutoUpdate => ({
    enabled: false,
    reason,
    install: () => undefined,
    stop: () => undefined,
  });
  if (!deps.isPackaged) return off('This is a development build.');
  if (deps.env.ARRHUB_DESKTOP_UPDATES === 'off') return off('ARRHUB_DESKTOP_UPDATES is off.');

  const updater = deps.updater();
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-downloaded', (info) => {
    deps.onReady(info.version);
  });
  // A failed check, such as when offline, waits for the next one.
  updater.on('error', (error) => {
    deps.log(`Update check failed: ${error.message}`);
  });
  const check = () => {
    updater.checkForUpdates().catch((error: unknown) => {
      deps.log(`Update check failed: ${String(error)}`);
    });
  };
  const stop = (deps.schedule ?? defaultSchedule)(check, checkEveryMs, 30_000);
  return {
    enabled: true,
    install: () => {
      updater.quitAndInstall();
    },
    stop,
  };
};
