import { describe, expect, it } from 'vitest';
import { parseSettings, SettingsStore } from './settings.js';
import { MemoryFileSystem } from './testing/fakes.js';

describe('parseSettings', () => {
  it('keeps valid settings', () => {
    const settings = {
      serverUrl: 'http://127.0.0.1:4848',
      local: { kind: 'process', dir: 'C:/x', version: 'v1', port: 4848 },
      window: { x: 10, y: 20, width: 900, height: 700, maximized: true },
    };
    expect(parseSettings(settings)).toEqual(settings);
  });

  it('drops what is broken and keeps the rest', () => {
    expect(
      parseSettings({
        serverUrl: '',
        local: { kind: 'process', version: 'v1', port: 4848 },
        window: { x: 'left', y: 3, width: 900, height: 700 },
        extra: true,
      }),
    ).toEqual({ window: { width: 900, height: 700, maximized: false } });
    expect(parseSettings({ local: { kind: 'linux-service', version: 'v1', port: 0 } })).toEqual({});
    expect(parseSettings(null)).toEqual({});
    expect(parseSettings([1])).toEqual({});
  });

  it('reads a Linux service install', () => {
    expect(parseSettings({ local: { kind: 'linux-service', version: 'v2', port: 4849 } })).toEqual({
      local: { kind: 'linux-service', version: 'v2', port: 4849 },
    });
  });
});

describe('SettingsStore', () => {
  it('starts empty, saves changes and reads them back', async () => {
    const fs = new MemoryFileSystem();
    const store = new SettingsStore('/data/settings.json', fs);
    expect(await store.load()).toEqual({});

    await store.update({ serverUrl: 'http://nas:4848' });
    await store.update({ window: { width: 800, height: 600, maximized: false } });
    expect(store.get()).toEqual({
      serverUrl: 'http://nas:4848',
      window: { width: 800, height: 600, maximized: false },
    });

    const again = new SettingsStore('/data/settings.json', fs);
    expect(await again.load()).toEqual(store.get());
  });

  it('removes a setting given as undefined', async () => {
    const store = new SettingsStore('/s.json', new MemoryFileSystem());
    await store.update({
      serverUrl: 'http://127.0.0.1:4848',
      local: { kind: 'linux-service', version: 'v1', port: 4848 },
    });
    await store.update({ serverUrl: 'http://nas:4848', local: undefined });
    expect(store.get()).toEqual({ serverUrl: 'http://nas:4848' });
  });

  it('treats a broken file as no settings', async () => {
    const fs = new MemoryFileSystem();
    await fs.writeText('/s.json', '{ not json');
    expect(await new SettingsStore('/s.json', fs).load()).toEqual({});
  });
});
