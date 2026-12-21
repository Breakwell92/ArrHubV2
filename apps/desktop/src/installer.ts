// Install mode: puts the ArrHub server on this computer from the latest release.
//
// Windows: the release tarball is unpacked into a per-user folder and this app runs its bundled
// Node as a child process (see local-server.ts). v1 ran Radarr, Sonarr, Prowlarr and qBittorrent the
// same way (ManagedService in electron/main/services/serviceManager.ts), not as Windows services, and
// so does this: no administrator rights, nothing left running after the app quits.
//
// Linux: the release's own deploy/install.sh sets up the headless systemd service, run through
// pkexec so the desktop asks for the administrator password.
import { join } from 'node:path';
import type { Download } from './download.js';
import type { Release, ReleaseTarget } from './release.js';
import { releaseTarget } from './release.js';
import type { LocalInstall } from './settings.js';
import type { FileSystem, IsPortFree, RunCommand } from './system.js';

export const defaultPort = 4848;
/** Radarr, Sonarr, Prowlarr and qBittorrent's ports, which install.sh refuses too. */
const reservedPorts = new Set([7878, 8989, 9696, 8080]);

export type InstallSupport =
  | { supported: true; kind: LocalInstall['kind']; target: ReleaseTarget }
  | { supported: false; reason: string };

export const installSupport = (platform: NodeJS.Platform, arch: string): InstallSupport => {
  const target = releaseTarget(platform, arch);
  if (!target) {
    return {
      supported: false,
      reason:
        platform === 'darwin'
          ? 'There is no ArrHub server build for macOS. Run the server on another computer and use it from here.'
          : `There is no ArrHub server build for ${platform} on ${arch}.`,
    };
  }
  return { supported: true, kind: platform === 'win32' ? 'process' : 'linux-service', target };
};

/** The first free port from `from`, skipping the production apps' ports. */
export const pickPort = async (isPortFree: IsPortFree, from = defaultPort, tries = 20) => {
  for (let port = from; port < from + tries; port++) {
    if (!reservedPorts.has(port) && (await isPortFree(port))) return port;
  }
  throw new Error(`No free port from ${String(from)} to ${String(from + tries - 1)}.`);
};

export type InstallStep = 'finding' | 'downloading' | 'unpacking' | 'installing' | 'done';
export interface InstallProgress {
  step: InstallStep;
  /** While downloading, when the size is known. */
  percent?: number;
}

export interface InstallerDeps {
  platform: NodeJS.Platform;
  arch: string;
  /** For Windows' own tar.exe, under %SystemRoot%. */
  env: NodeJS.ProcessEnv;
  /** The per-user folder for downloads and unpacked releases, in Electron's userData. */
  root: string;
  findRelease: (target: ReleaseTarget) => Promise<Release>;
  download: Download;
  run: RunCommand;
  fs: FileSystem;
  isPortFree: IsPortFree;
}

export interface InstallOptions {
  /** Linux: folders the service may read and write media in, passed as --media. */
  mediaFolders?: string[];
  /** Keep this port, such as when reinstalling over the app's own earlier install. */
  port?: number;
  onProgress?: (progress: InstallProgress) => void;
}

/** Windows' bsdtar reads C:\ paths; GNU tar would read them as a remote host, so paths stay relative. */
const tarCommand = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  platform === 'win32' ? join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

const lastLines = (text: string) => text.trim().split(/\r?\n/).slice(-5).join('\n');

export const install = async (
  deps: InstallerDeps,
  options: InstallOptions = {},
): Promise<LocalInstall> => {
  const support = installSupport(deps.platform, deps.arch);
  if (!support.supported) throw new Error(support.reason);
  const progress = options.onProgress ?? (() => undefined);
  const { fs } = deps;

  progress({ step: 'finding' });
  const release = await deps.findRelease(support.target);
  const name = release.file.replace(/\.tar\.gz$/, '');
  const downloads = join(deps.root, 'download');
  await fs.remove(downloads);
  await fs.mkdir(join(downloads, 'unpacked'));

  progress({ step: 'downloading', percent: 0 });
  await deps.download(release.url, join(downloads, release.file), release.sha256, (percent) => {
    progress({ step: 'downloading', percent });
  });

  progress({ step: 'unpacking' });
  const tar = await deps.run(
    tarCommand(deps.platform, deps.env),
    ['-xzf', release.file, '-C', 'unpacked'],
    { cwd: downloads },
  );
  if (tar.code !== 0) throw new Error(`The release didn't unpack:\n${lastLines(tar.stderr)}`);
  const unpacked = join(downloads, 'unpacked', name);
  const node = support.kind === 'process' ? join('node', 'node.exe') : join('node', 'bin', 'node');
  for (const file of ['server.js', node]) {
    if (!(await fs.exists(join(unpacked, file)))) {
      throw new Error(`The release has no ${file}. It may be damaged or the wrong build.`);
    }
  }

  progress({ step: 'installing' });
  const port = options.port ?? (await pickPort(deps.isPortFree));
  let installed: LocalInstall;
  if (support.kind === 'process') {
    const releases = join(deps.root, 'releases');
    const dir = join(releases, name);
    await fs.mkdir(releases);
    await fs.remove(dir);
    await fs.rename(unpacked, dir);
    // Older releases go once the new one is in place. The caller stops the server first.
    for (const folder of await fs.readdir(releases)) {
      if (folder !== name) await fs.remove(join(releases, folder));
    }
    installed = { kind: 'process', dir, version: release.version, port };
  } else {
    await runInstallScript(deps.run, unpacked, port, options.mediaFolders ?? []);
    installed = { kind: 'linux-service', version: release.version, port };
  }
  await fs.remove(downloads);
  progress({ step: 'done' });
  return installed;
};

/** Runs the release's install.sh as root. pkexec shows the desktop's password prompt. */
const runInstallScript = async (
  run: RunCommand,
  folder: string,
  port: number,
  mediaFolders: string[],
) => {
  const script = join(folder, 'install.sh');
  const args = [
    '/bin/bash',
    script,
    '--port',
    String(port),
    ...mediaFolders.flatMap((folder) => ['--media', folder]),
  ];
  let result;
  try {
    result = await run('pkexec', args);
  } catch {
    throw new Error(
      `pkexec isn't available, so ArrHub can't ask for the administrator password. Run it yourself:\n  sudo ${script} --port ${String(port)}`,
    );
  }
  // pkexec exits 126 when the password prompt is dismissed and 127 when it can't authorise.
  if (result.code === 126 || result.code === 127) {
    throw new Error('The install was cancelled at the password prompt.');
  }
  if (result.code !== 0) {
    throw new Error(`install.sh failed:\n${lastLines(result.stderr || result.stdout)}`);
  }
};
