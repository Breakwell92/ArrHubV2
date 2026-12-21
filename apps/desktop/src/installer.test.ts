import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Download } from './download.js';
import {
  install,
  installSupport,
  pickPort,
  type InstallerDeps,
  type InstallProgress,
} from './installer.js';
import type { Release } from './release.js';
import { fakeRun, MemoryFileSystem, type CommandCall } from './testing/fakes.js';

const root = join('/userData', 'server');
const downloads = join(root, 'download');

const releaseFor = (target: string): Release => ({
  version: 'v0.3.0',
  file: `arrhub-v0.3.0-${target}.tar.gz`,
  url: `https://example.invalid/arrhub-v0.3.0-${target}.tar.gz`,
  sha256: 'c'.repeat(64),
});

/** A tar that "unpacks" a release with the files the installer checks for. */
const setup = (
  platform: NodeJS.Platform,
  options: {
    files?: string[];
    answer?: (call: CommandCall) => Partial<{ code: number | null; stderr: string }> | Error;
    free?: (port: number) => boolean;
  } = {},
) => {
  const target = platform === 'win32' ? 'win-x64' : 'linux-x64';
  const name = `arrhub-v0.3.0-${target}`;
  const fs = new MemoryFileSystem();
  const node = platform === 'win32' ? join('node', 'node.exe') : join('node', 'bin', 'node');
  const { run, calls } = fakeRun((call) => {
    if (call.args[0] === '-xzf') {
      for (const file of options.files ?? ['server.js', node]) {
        void fs.writeText(join(downloads, 'unpacked', name, file), '');
      }
    }
    return options.answer?.(call) ?? {};
  });
  const download = vi.fn<Download>(() => Promise.resolve());
  const deps: InstallerDeps = {
    platform,
    arch: 'x64',
    env: { SystemRoot: 'C:\\Windows' },
    root,
    findRelease: (wanted) => Promise.resolve(releaseFor(wanted)),
    download,
    run,
    fs,
    isPortFree: (port) => Promise.resolve(options.free?.(port) ?? true),
  };
  return { deps, fs, calls, download, name };
};

describe('installSupport', () => {
  it('installs a child process on Windows and a service on Linux', () => {
    expect(installSupport('win32', 'x64')).toEqual({
      supported: true,
      kind: 'process',
      target: 'win-x64',
    });
    expect(installSupport('linux', 'x64')).toEqual({
      supported: true,
      kind: 'linux-service',
      target: 'linux-x64',
    });
  });

  it('has no install on macOS', () => {
    const support = installSupport('darwin', 'arm64');
    expect(support.supported).toBe(false);
    expect(support.supported ? '' : support.reason).toMatch(/no ArrHub server build for macOS/);
  });
});

describe('pickPort', () => {
  it('takes the first free port, skipping the production apps', async () => {
    expect(await pickPort((port) => Promise.resolve(port === 4850))).toBe(4850);
    expect(await pickPort(() => Promise.resolve(true), 8080)).toBe(8081);
    await expect(pickPort(() => Promise.resolve(false), 4550, 3)).rejects.toThrow(/4550 to 4552/);
  });
});

describe('install on Windows', () => {
  it('downloads, checks, unpacks and moves the release into the per-user folder', async () => {
    const { deps, fs, calls, download, name } = setup('win32', { free: (port) => port !== 4848 });
    await fs.writeText(join(root, 'releases', 'arrhub-v0.2.0-win-x64', 'server.js'), 'old');
    const progress: InstallProgress[] = [];
    const installed = await install(deps, { onProgress: (step) => progress.push(step) });

    const dir = join(root, 'releases', name);
    expect(installed).toEqual({ kind: 'process', dir, version: 'v0.3.0', port: 4849 });
    expect(download).toHaveBeenCalledWith(
      releaseFor('win-x64').url,
      join(downloads, `${name}.tar.gz`),
      'c'.repeat(64),
      expect.any(Function),
    );
    expect(calls).toEqual([
      {
        command: join('C:\\Windows', 'System32', 'tar.exe'),
        args: ['-xzf', `${name}.tar.gz`, '-C', 'unpacked'],
        options: { cwd: downloads },
      },
    ]);
    expect(await fs.exists(join(dir, 'server.js'))).toBe(true);
    expect(await fs.readdir(join(root, 'releases'))).toEqual([name]);
    expect(await fs.exists(downloads)).toBe(false);
    expect(progress.map(({ step }) => step)).toEqual([
      'finding',
      'downloading',
      'unpacking',
      'installing',
      'done',
    ]);
  });

  it('keeps a port it is given', async () => {
    const { deps } = setup('win32', { free: () => false });
    expect((await install(deps, { port: 4555 })).port).toBe(4555);
  });

  it('stops when tar fails', async () => {
    const { deps } = setup('win32', { answer: () => ({ code: 1, stderr: 'tar: bad header' }) });
    await expect(install(deps)).rejects.toThrow(/didn't unpack:\ntar: bad header/);
  });

  it('stops when the release has no Node', async () => {
    const { deps } = setup('win32', { files: ['server.js'] });
    await expect(install(deps)).rejects.toThrow(/has no node/);
  });

  it('stops when the download fails its checksum', async () => {
    const { deps, download, calls } = setup('win32');
    download.mockRejectedValueOnce(new Error('SHA-256 mismatch'));
    await expect(install(deps)).rejects.toThrow('SHA-256 mismatch');
    expect(calls).toEqual([]);
  });
});

describe('install on Linux', () => {
  it("runs the release's install.sh through pkexec", async () => {
    const { deps, calls, fs, name } = setup('linux');
    const installed = await install(deps, { mediaFolders: ['/srv/films', '/srv/tv'] });
    expect(installed).toEqual({ kind: 'linux-service', version: 'v0.3.0', port: 4848 });
    expect(calls.map(({ command }) => command)).toEqual(['tar', 'pkexec']);
    expect(calls[1]?.args).toEqual([
      '/bin/bash',
      join(downloads, 'unpacked', name, 'install.sh'),
      '--port',
      '4848',
      '--media',
      '/srv/films',
      '--media',
      '/srv/tv',
    ]);
    expect(await fs.exists(downloads)).toBe(false);
  });

  it('says when the password prompt was dismissed', async () => {
    const { deps } = setup('linux', {
      answer: ({ command }) => (command === 'pkexec' ? { code: 126 } : {}),
    });
    await expect(install(deps)).rejects.toThrow(/cancelled at the password prompt/);
  });

  it('shows the end of install.sh output when it fails', async () => {
    const { deps } = setup('linux', {
      answer: ({ command }) =>
        command === 'pkexec' ? { code: 1, stderr: 'install.sh: this needs systemd\n' } : {},
    });
    await expect(install(deps)).rejects.toThrow(
      /install.sh failed:\ninstall.sh: this needs systemd/,
    );
  });

  it('says how to run it by hand without pkexec', async () => {
    const { deps } = setup('linux', {
      answer: ({ command }) => (command === 'pkexec' ? new Error('ENOENT') : {}),
    });
    await expect(install(deps)).rejects.toThrow(/pkexec isn't available.*\n\s+sudo .*install.sh/);
  });
});

it('refuses to install on macOS', async () => {
  const { deps, calls } = setup('darwin');
  await expect(install(deps)).rejects.toThrow(/macOS/);
  expect(calls).toEqual([]);
});
