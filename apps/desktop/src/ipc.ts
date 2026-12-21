// The messages between the first-run window and the main process. preload.cts repeats the channel
// names, as a CommonJS preload can't import this ES module; ipc.test.ts checks that they match.
import type { InstallProgress, InstallSupport } from './installer.js';
import type { WebPage } from './server.js';

export const channels = {
  info: 'setup:info',
  useServer: 'setup:use-server',
  pickFolder: 'setup:pick-folder',
  install: 'setup:install',
  progress: 'setup:progress',
  finish: 'setup:finish',
} as const;

export interface SetupInfo {
  install: InstallSupport;
  /** The address in use, when changing server. */
  serverUrl: string | undefined;
  defaultUrl: string;
}

export type Outcome = { ok: true; url: string } | { ok: false; message: string };

/** What preload.cts puts on `window.arrhub` in the first-run window. */
export interface SetupApi {
  info(): Promise<SetupInfo>;
  useServer(url: string): Promise<Outcome>;
  pickFolder(): Promise<string | undefined>;
  install(options: { mediaFolders: string[] }): Promise<Outcome>;
  onProgress(listener: (progress: InstallProgress) => void): void;
  finish(page: WebPage): Promise<void>;
}
