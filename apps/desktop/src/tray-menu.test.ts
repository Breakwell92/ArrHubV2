import { describe, expect, it } from 'vitest';
import { statusLine, tooltip, trayMenu, type TrayItem, type TrayView } from './tray-menu.js';

const view = (patch: Partial<TrayView> = {}): TrayView => ({
  serverUrl: 'http://nas:4848',
  server: { state: 'running', version: '0.3.0', problems: [] },
  control: undefined,
  updateReady: undefined,
  ...patch,
});

const labels = (items: TrayItem[]) =>
  items.map((item) =>
    item.type === 'separator' ? '---' : `${item.label}${item.enabled ? '' : ' (off)'}`,
  );

describe('statusLine', () => {
  it('describes the server', () => {
    expect(statusLine(view({ serverUrl: undefined }))).toBe('ArrHub: not set up');
    expect(statusLine(view({ server: undefined }))).toBe('ArrHub: checking…');
    expect(statusLine(view())).toBe('ArrHub 0.3.0: running');
    expect(statusLine(view({ server: { state: 'running', problems: ['a', 'b'] } }))).toBe(
      'ArrHub: running, 2 problems',
    );
    expect(statusLine(view({ server: { state: 'unreachable', problems: [] } }))).toBe(
      'ArrHub: not answering',
    );
    expect(
      statusLine(view({ server: { state: 'unreachable', problems: [] }, control: 'failed' })),
    ).toBe('ArrHub: failed to start');
    expect(statusLine(view({ control: 'starting' }))).toBe('ArrHub: starting…');
  });

  it('lists the problems in the tooltip', () => {
    expect(tooltip(view({ server: { state: 'running', problems: ['Disk low'] } }))).toBe(
      'ArrHub: running, 1 problem\nDisk low',
    );
  });
});

describe('trayMenu', () => {
  it('offers setup before the first-run choice', () => {
    expect(labels(trayMenu(view({ serverUrl: undefined, server: undefined })))).toEqual([
      'ArrHub: not set up (off)',
      '---',
      'Set up ArrHub…',
      '---',
      'Quit',
    ]);
  });

  it('has no start or stop for a server this app did not install', () => {
    expect(labels(trayMenu(view()))).toEqual([
      'ArrHub 0.3.0: running (off)',
      '---',
      'Open ArrHub',
      '---',
      'Connect qBittorrent…',
      'Import from Radarr, Sonarr and Prowlarr…',
      'Open on a phone…',
      'Change server…',
      '---',
      'Quit',
    ]);
  });

  it('starts and stops a local server', () => {
    expect(labels(trayMenu(view({ control: 'running' })))).toContain('Stop server');
    expect(
      labels(
        trayMenu(view({ control: 'stopped', server: { state: 'unreachable', problems: [] } })),
      ),
    ).toEqual(expect.arrayContaining(['Start server', 'Open on a phone… (off)']));
    expect(labels(trayMenu(view({ control: 'stopping' })))).toContain('Stop server (off)');
  });

  it('offers a downloaded update', () => {
    const items = trayMenu(view({ updateReady: '0.2.0' }));
    expect(items).toContainEqual({
      type: 'item',
      label: 'Restart to update to 0.2.0',
      action: 'install-update',
      enabled: true,
    });
  });
});
