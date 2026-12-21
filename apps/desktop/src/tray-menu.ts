// The tray icon's menu and tooltip, as plain data. main.ts turns it into Electron's Menu.
import type { ControlState } from './local-server.js';
import type { ServerView } from './server.js';

export type TrayAction =
  | 'open'
  | 'start'
  | 'stop'
  | 'connect-qbittorrent'
  | 'arr-import'
  | 'phone'
  | 'change-server'
  | 'install-update'
  | 'quit';

export type TrayItem =
  { type: 'separator' } | { type: 'item'; label: string; action?: TrayAction; enabled: boolean };

export interface TrayView {
  /** Missing before the first-run choice. */
  serverUrl: string | undefined;
  server: ServerView | undefined;
  /** Present when this app installed the server and can start and stop it. */
  control: ControlState | undefined;
  /** Set when a new version of the desktop app is downloaded and ready. */
  updateReady: string | undefined;
}

export const statusLine = ({ serverUrl, server, control }: TrayView): string => {
  if (serverUrl === undefined) return 'ArrHub: not set up';
  if (control === 'starting') return 'ArrHub: starting…';
  if (control === 'stopping') return 'ArrHub: stopping…';
  if (!server) return 'ArrHub: checking…';
  if (server.state === 'unreachable') {
    return control === 'failed' ? 'ArrHub: failed to start' : 'ArrHub: not answering';
  }
  const version = server.version === undefined ? '' : ` ${server.version}`;
  if (server.problems.length > 0) {
    const count = server.problems.length;
    return `ArrHub${version}: running, ${String(count)} ${count === 1 ? 'problem' : 'problems'}`;
  }
  return `ArrHub${version}: running`;
};

export const tooltip = (view: TrayView): string =>
  [statusLine(view), ...(view.server?.problems ?? [])].join('\n');

export const trayMenu = (view: TrayView): TrayItem[] => {
  const ready = view.serverUrl !== undefined;
  const answering = view.server?.state === 'running';
  const items: TrayItem[] = [
    { type: 'item', label: statusLine(view), enabled: false },
    { type: 'separator' },
    {
      type: 'item',
      label: ready ? 'Open ArrHub' : 'Set up ArrHub…',
      action: 'open',
      enabled: true,
    },
  ];
  if (view.control !== undefined) {
    const busy = view.control === 'starting' || view.control === 'stopping';
    items.push(
      answering
        ? { type: 'item', label: 'Stop server', action: 'stop', enabled: !busy }
        : { type: 'item', label: 'Start server', action: 'start', enabled: !busy },
    );
  }
  if (ready) {
    items.push(
      { type: 'separator' },
      { type: 'item', label: 'Connect qBittorrent…', action: 'connect-qbittorrent', enabled: true },
      {
        type: 'item',
        label: 'Import from Radarr, Sonarr and Prowlarr…',
        action: 'arr-import',
        enabled: true,
      },
      { type: 'item', label: 'Open on a phone…', action: 'phone', enabled: answering },
      { type: 'item', label: 'Change server…', action: 'change-server', enabled: true },
    );
  }
  if (view.updateReady !== undefined) {
    items.push(
      { type: 'separator' },
      {
        type: 'item',
        label: `Restart to update to ${view.updateReady}`,
        action: 'install-update',
        enabled: true,
      },
    );
  }
  items.push({ type: 'separator' }, { type: 'item', label: 'Quit', action: 'quit', enabled: true });
  return items;
};
