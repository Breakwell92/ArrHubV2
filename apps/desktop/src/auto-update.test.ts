import { describe, expect, it, vi } from 'vitest';
import { checkEveryMs, startAutoUpdate, type AutoUpdateDeps, type Updater } from './auto-update.js';

const fakeUpdater = () => {
  const listeners = new Map<string, (value: never) => void>();
  const checkForUpdates = vi.fn(() => Promise.resolve());
  const quitAndInstall = vi.fn();
  const updater = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on: (event: string, listener: (value: never) => void) => {
      listeners.set(event, listener);
      return updater;
    },
    checkForUpdates,
    quitAndInstall,
  };
  const emit = (event: string, value: unknown) => {
    listeners.get(event)?.(value as never);
  };
  return { updater: updater as Updater, emit, checkForUpdates, quitAndInstall };
};

const deps = (patch: Partial<AutoUpdateDeps> = {}) => {
  const { updater, emit, checkForUpdates, quitAndInstall } = fakeUpdater();
  const checks: (() => void)[] = [];
  const all: AutoUpdateDeps = {
    updater: () => updater,
    isPackaged: true,
    env: {},
    onReady: vi.fn(),
    log: vi.fn(),
    schedule: (check, every, first) => {
      expect(every).toBe(checkEveryMs);
      expect(first).toBeGreaterThan(0);
      checks.push(check);
      return vi.fn();
    },
    ...patch,
  };
  return { all, updater, emit, checks, checkForUpdates, quitAndInstall };
};

describe('startAutoUpdate', () => {
  it('is off in a development build, without touching electron-updater', () => {
    const updater = vi.fn();
    const update = startAutoUpdate({ ...deps().all, isPackaged: false, updater });
    expect(update).toMatchObject({ enabled: false, reason: 'This is a development build.' });
    expect(updater).not.toHaveBeenCalled();
  });

  it('can be switched off', () => {
    const update = startAutoUpdate({ ...deps().all, env: { ARRHUB_DESKTOP_UPDATES: 'off' } });
    expect(update.enabled).toBe(false);
  });

  it('checks on a schedule, downloads by itself and reports when ready', () => {
    const { all, updater, emit, checks, checkForUpdates, quitAndInstall } = deps();
    const update = startAutoUpdate(all);
    expect(update.enabled).toBe(true);
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);

    checks[0]?.();
    expect(checkForUpdates).toHaveBeenCalledOnce();
    emit('update-downloaded', { version: '0.2.0' });
    expect(all.onReady).toHaveBeenCalledWith('0.2.0');
    emit('error', new Error('offline'));
    expect(all.log).toHaveBeenCalledWith('Update check failed: offline');

    update.install();
    expect(quitAndInstall).toHaveBeenCalledOnce();
  });

  it('logs a failed check rather than throwing', async () => {
    const { all, checks, checkForUpdates } = deps();
    checkForUpdates.mockRejectedValueOnce(new Error('404'));
    startAutoUpdate(all);
    checks[0]?.();
    await vi.waitFor(() => {
      expect(all.log).toHaveBeenCalledWith('Update check failed: Error: 404');
    });
  });
});
