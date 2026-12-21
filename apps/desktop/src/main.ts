// The Electron main process. This is the only module, with preload.cts, that imports Electron: it
// wires windows, the tray and IPC to the plain modules beside it, which tests run without Electron.
import { join } from 'node:path';
// electron-builder wants Electron as a devDependency; the Electron runtime provides it.
/* eslint-disable arrhub/package-boundaries */
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';
/* eslint-enable arrhub/package-boundaries */
import electronUpdater from 'electron-updater';
import { startAutoUpdate, type AutoUpdate } from './auto-update.js';
import { createDownload } from './download.js';
import { install, installSupport } from './installer.js';
import { channels, type Outcome, type SetupInfo } from './ipc.js';
import {
  createControl,
  LinuxServiceControl,
  ProcessControl,
  sleep,
  type ServerControl,
} from './local-server.js';
import { decideNavigation } from './navigation.js';
import { phoneAddress, phonePageHtml } from './phone.js';
import { findRelease } from './release.js';
import {
  checkHealth,
  normaliseServerUrl,
  pageUrl,
  readServerView,
  webPages,
  type ServerView,
  type WebPage,
} from './server.js';
import { SettingsStore } from './settings.js';
import { setupPageHtml, unreachablePageHtml } from './setup-page.js';
import {
  nodeFileSystem,
  nodeIsPortFree,
  nodeRunCommand,
  nodeSpawnProcess,
  type RunCommand,
} from './system.js';
import { trayMenu, tooltip, type TrayAction } from './tray-menu.js';
import { captureBounds, minimumSize, restoreBounds } from './window-state.js';

const here = import.meta.dirname;
const iconPath = join(here, '..', 'assets', 'icon.png');
const pollEveryMs = 10_000;
const defaultUrl = 'http://localhost:4848';

// Chromium's Linux sandbox needs a setuid helper that an AppImage can't set up, and the flag must
// be on the command line before Chromium starts, so the app starts itself again with it. Ported
// from v1's electron/main/index.ts (DAN-36); the .deb's launcher passes it already.
if (process.platform === 'linux' && app.isPackaged && !process.argv.includes('--no-sandbox')) {
  app.relaunch({ args: [...process.argv.slice(1), '--no-sandbox'] });
  app.exit(0);
}

const store = new SettingsStore(join(app.getPath('userData'), 'settings.json'), nodeFileSystem);
const run: RunCommand = nodeRunCommand;

let mainWindow: BrowserWindow | undefined;
let setupWindow: BrowserWindow | undefined;
let phoneWindow: BrowserWindow | undefined;
let tray: Tray | undefined;
let control: ServerControl | undefined;
let serverView: ServerView | undefined;
let autoUpdate: AutoUpdate | undefined;
let updateReady: string | undefined;
let installing = false;
let quitting = false;
let stoppedForQuit = false;

const dataUrl = (html: string) => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

/** No Node, no preload: the server's web UI runs as it does in a browser. */
const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false } as const;

/** Keeps a window on the server's own pages; links elsewhere open in the system browser. */
const guardNavigation = (contents: WebContents) => {
  const serverUrl = () => store.get().serverUrl ?? '';
  contents.setWindowOpenHandler(({ url }) => {
    const decision = decideNavigation(serverUrl(), url);
    if (decision === 'external') void shell.openExternal(url);
    if (decision !== 'allow') return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: iconPath, webPreferences },
    };
  });
  contents.on('will-navigate', (event, url) => {
    const decision = decideNavigation(serverUrl(), url);
    if (decision === 'allow') return;
    event.preventDefault();
    if (decision === 'external') void shell.openExternal(url);
  });
};

const saveBounds = (window: BrowserWindow) => {
  if (window.isDestroyed() || window.isMinimized()) return;
  void store.update({ window: captureBounds(window.getNormalBounds(), window.isMaximized()) });
};

const createMainWindow = () => {
  const bounds = restoreBounds(
    store.get().window,
    screen.getAllDisplays().map((display) => display.workArea),
  );
  const window = new BrowserWindow({
    ...(bounds.x === undefined ? {} : { x: bounds.x }),
    ...(bounds.y === undefined ? {} : { y: bounds.y }),
    width: bounds.width,
    height: bounds.height,
    minWidth: minimumSize.width,
    minHeight: minimumSize.height,
    show: false,
    title: 'ArrHub',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences,
  });
  if (bounds.maximized) window.maximize();
  window.once('ready-to-show', () => {
    window.show();
  });
  guardNavigation(window.webContents);
  window.webContents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    // -3 is a navigation that was replaced by another, not a failure.
    if (!isMainFrame || code === -3 || url.startsWith('data:')) return;
    void window.loadURL(dataUrl(unreachablePageHtml(store.get().serverUrl ?? url)));
  });
  let saveTimer: NodeJS.Timeout | undefined;
  const saveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveBounds(window);
    }, 500);
  };
  window.on('resize', saveSoon);
  window.on('move', saveSoon);
  // Closing the window keeps the app in the tray. Quit is in the tray's menu.
  window.on('close', (event) => {
    saveBounds(window);
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  window.on('closed', () => {
    mainWindow = undefined;
  });
  return window;
};

const showMain = (page: WebPage = 'home') => {
  const { serverUrl } = store.get();
  if (serverUrl === undefined) {
    showSetup();
    return;
  }
  mainWindow ??= createMainWindow();
  const target = pageUrl(serverUrl, page);
  if (page !== 'home' || !mainWindow.webContents.getURL().startsWith(serverUrl)) {
    void mainWindow.loadURL(target);
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
};

const showSetup = () => {
  if (setupWindow) {
    setupWindow.focus();
    return;
  }
  const window = new BrowserWindow({
    width: 640,
    height: 760,
    title: 'Set up ArrHub',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: { ...webPreferences, preload: join(here, 'preload.cjs') },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  window.on('closed', () => {
    setupWindow = undefined;
  });
  void window.loadURL(dataUrl(setupPageHtml()));
  setupWindow = window;
};

const showPhone = async () => {
  const { serverUrl } = store.get();
  if (serverUrl === undefined) return;
  const html = await phonePageHtml(await phoneAddress(fetch, serverUrl));
  phoneWindow?.close();
  const window = new BrowserWindow({
    width: 380,
    height: 560,
    resizable: false,
    title: 'Open ArrHub on a phone',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences,
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.on('closed', () => {
    phoneWindow = undefined;
  });
  void window.loadURL(dataUrl(html));
  phoneWindow = window;
};

const refresh = async () => {
  const { serverUrl } = store.get();
  if (control instanceof LinuxServiceControl) await control.refresh();
  serverView = serverUrl === undefined ? undefined : await readServerView(fetch, serverUrl);
  updateTray();
};

const updateTray = () => {
  if (!tray) return;
  const view = {
    serverUrl: store.get().serverUrl,
    server: serverView,
    control: control?.state,
    updateReady,
  };
  const template: MenuItemConstructorOptions[] = trayMenu(view).map((item) =>
    item.type === 'separator'
      ? { type: 'separator' }
      : {
          label: item.label,
          enabled: item.enabled,
          ...(item.action === undefined ? {} : { click: () => void onTrayAction(item.action) }),
        },
  );
  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(tooltip(view));
};

const onTrayAction = async (action: TrayAction | undefined) => {
  switch (action) {
    case 'open':
      showMain();
      break;
    case 'start':
    case 'stop':
      if (!control) break;
      await control[action]();
      if (control.error !== undefined) dialog.showErrorBox('ArrHub', control.error);
      await refresh();
      break;
    case 'connect-qbittorrent':
      showMain('downloadClient');
      break;
    case 'arr-import':
      showMain('arrImport');
      break;
    case 'phone':
      await showPhone();
      break;
    case 'change-server':
      showSetup();
      break;
    case 'install-update':
      // The server this app runs stops first, as it does on any quit.
      quitting = true;
      stoppedForQuit = true;
      if (control instanceof ProcessControl) await control.stop();
      autoUpdate?.install();
      break;
    case 'quit':
      app.quit();
      break;
    case undefined:
      break;
  }
};

const useControl = (next: ServerControl | undefined) => {
  control = next;
  control?.onChange(updateTray);
};

const controlDeps = {
  platform: process.platform,
  env: process.env,
  spawn: nodeSpawnProcess,
  run,
  fetch,
};

/** Waits for a freshly installed service to answer. */
const waitForHealth = async (url: string, seconds: number) => {
  for (let tries = 0; tries < seconds; tries++) {
    if ((await checkHealth(fetch, url, 1000)).ok) return true;
    await sleep(1000);
  }
  return false;
};

const registerIpc = () => {
  const handle = (
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      // Only the first-run window may ask.
      if (!setupWindow || event.sender !== setupWindow.webContents) {
        throw new Error('Not allowed');
      }
      return handler(event, ...args);
    });
  };

  handle(channels.info, (): SetupInfo => ({
    install: installSupport(process.platform, process.arch),
    serverUrl: store.get().serverUrl,
    defaultUrl,
  }));

  handle(channels.useServer, async (_event, input: unknown): Promise<Outcome> => {
    const url = typeof input === 'string' ? normaliseServerUrl(input) : undefined;
    if (url === undefined)
      return { ok: false, message: 'Enter a web address, such as http://192.168.1.10:4848.' };
    const health = await checkHealth(fetch, url);
    if (!health.ok) return health;
    // Another server: the one this app ran stops, and its files stay for a later reinstall.
    const local = store.get().local;
    if (local && url !== `http://127.0.0.1:${String(local.port)}`) {
      if (control instanceof ProcessControl) await control.stop();
      useControl(undefined);
      await store.update({ serverUrl: url, local: undefined });
    } else {
      await store.update({ serverUrl: url });
    }
    void refresh();
    return { ok: true, url };
  });

  handle(channels.pickFolder, async () => {
    if (!setupWindow) return undefined;
    const result = await dialog.showOpenDialog(setupWindow, {
      title: 'A folder ArrHub may put media in',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });

  handle(channels.install, async (event, options: unknown): Promise<Outcome> => {
    if (installing) return { ok: false, message: 'An install is already running.' };
    installing = true;
    try {
      const mediaFolders =
        typeof options === 'object' && options !== null && 'mediaFolders' in options
          ? (options.mediaFolders as unknown[]).filter((folder) => typeof folder === 'string')
          : [];
      // Its files are replaced, so the server this app runs stops first.
      if (control instanceof ProcessControl) await control.stop();
      const previous = store.get().local;
      const installed = await install(
        {
          platform: process.platform,
          arch: process.arch,
          env: process.env,
          root: join(app.getPath('userData'), 'server'),
          findRelease: (target) => findRelease(fetch, target),
          download: createDownload(fetch),
          run,
          fs: nodeFileSystem,
          isPortFree: nodeIsPortFree,
        },
        {
          mediaFolders,
          ...(previous === undefined ? {} : { port: previous.port }),
          onProgress: (progress) => {
            event.sender.send(channels.progress, progress);
          },
        },
      );
      const url = `http://127.0.0.1:${String(installed.port)}`;
      await store.update({ serverUrl: url, local: installed });
      useControl(createControl(installed, controlDeps));
      if (control instanceof ProcessControl) await control.start();
      const answering = await waitForHealth(url, 30);
      void refresh();
      if (!answering) {
        return {
          ok: false,
          message: `ArrHub is installed but doesn't answer at ${url} yet.${control?.error ? `\n${control.error}` : ''}`,
        };
      }
      return { ok: true, url };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    } finally {
      installing = false;
    }
  });

  handle(channels.finish, (_event, page: unknown) => {
    showMain(typeof page === 'string' && page in webPages ? (page as WebPage) : 'home');
    setupWindow?.close();
  });
};

const start = async () => {
  await store.load();
  registerIpc();

  tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }));
  tray.on('click', () => {
    showMain();
  });
  updateTray();

  autoUpdate = startAutoUpdate({
    updater: () => electronUpdater.autoUpdater,
    isPackaged: app.isPackaged,
    env: process.env,
    onReady: (version) => {
      updateReady = version;
      updateTray();
    },
    log: (message) => {
      console.warn(message);
    },
  });

  const { local, serverUrl } = store.get();
  if (local) {
    useControl(createControl(local, controlDeps));
    if (control instanceof ProcessControl) await control.start();
  }
  if (serverUrl === undefined) showSetup();
  else showMain();
  await refresh();
  setInterval(() => void refresh(), pollEveryMs);
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMain();
  });
  // The app lives in the tray, so closing its windows doesn't quit it.
  app.on('window-all-closed', () => undefined);
  app.on('activate', () => {
    showMain();
  });
  app.on('before-quit', (event) => {
    quitting = true;
    autoUpdate?.stop();
    // The server this app runs stops with it.
    if (control instanceof ProcessControl && !stoppedForQuit) {
      stoppedForQuit = true;
      event.preventDefault();
      void control.stop().finally(() => {
        app.quit();
      });
    }
  });
  void app.whenReady().then(start);
}
