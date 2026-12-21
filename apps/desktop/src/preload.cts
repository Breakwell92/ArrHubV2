// Gives the first-run window `window.arrhub` (SetupApi in ipc.ts). Only that window loads it; the
// server's web UI runs without a preload. CommonJS, because a sandboxed preload can't be a module.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the CommonJS form of import
import electron = require('electron');

const { contextBridge, ipcRenderer } = electron;

const channels = {
  info: 'setup:info',
  useServer: 'setup:use-server',
  pickFolder: 'setup:pick-folder',
  install: 'setup:install',
  progress: 'setup:progress',
  finish: 'setup:finish',
} as const;

contextBridge.exposeInMainWorld('arrhub', {
  info: () => ipcRenderer.invoke(channels.info),
  useServer: (url: string) => ipcRenderer.invoke(channels.useServer, url),
  pickFolder: () => ipcRenderer.invoke(channels.pickFolder),
  install: (options: { mediaFolders: string[] }) => ipcRenderer.invoke(channels.install, options),
  onProgress: (listener: (progress: unknown) => void) => {
    ipcRenderer.on(channels.progress, (_event, progress: unknown) => {
      listener(progress);
    });
  },
  finish: (page: string) => ipcRenderer.invoke(channels.finish, page),
});
