// Finding the server release to install: the latest GitHub release of the ArrHub V2 repository, its
// tarball for this system, and the SHA-256 the release publishes for it. Ported from v1's
// electron/main/services/github.ts (findLatestAsset), for one repository and one naming scheme.
import type { Fetch } from './server.js';

export const releaseRepo = 'Breakwell92/ArrHubV2';

/** The targets deploy/build.js builds a tarball for. */
export type ReleaseTarget = 'win-x64' | 'linux-x64';

/**
 * The tarball this computer can run. Windows on Arm runs the x64 build under emulation. There is
 * no macOS build, so a Mac uses a server that is already running.
 */
export const releaseTarget = (
  platform: NodeJS.Platform,
  arch: string,
): ReleaseTarget | undefined => {
  if (platform === 'win32' && (arch === 'x64' || arch === 'arm64')) return 'win-x64';
  if (platform === 'linux' && arch === 'x64') return 'linux-x64';
  return undefined;
};

export interface Release {
  /** Such as v0.3.0, from the tarball's name: arrhub-<version>-<target>.tar.gz. */
  version: string;
  /** Such as arrhub-v0.3.0-win-x64.tar.gz. Unpacks to a folder of the same name without .tar.gz. */
  file: string;
  url: string;
  sha256: string;
}

interface GithubAsset {
  name: string;
  browser_download_url: string;
}

const headers = { accept: 'application/vnd.github+json', 'user-agent': 'arrhub-desktop' };

/** The hash listed for `file` in `sha256sum` output: `<hash>  <file>` or `<hash> *<file>`. */
export const parseChecksums = (text: string, file: string): string | undefined => {
  for (const line of text.split(/\r?\n/)) {
    const match = /^([a-f\d]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (match?.[2]?.trim() === file) return match[1]?.toLowerCase();
  }
  return undefined;
};

/**
 * The latest release's tarball for `target`. The release must also have a SHA256SUMS asset, or a
 * `<tarball>.sha256` one, that lists it: nothing is installed without a checksum.
 */
export const findRelease = async (
  fetch: Fetch,
  target: ReleaseTarget,
  repo = releaseRepo,
): Promise<Release> => {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) throw new Error(`${repo} has no published release yet.`);
  if (!response.ok) {
    throw new Error(
      `GitHub answered ${String(response.status)} when asked for the latest release.`,
    );
  }
  const release = (await response.json()) as { assets?: GithubAsset[] };
  const assets = release.assets ?? [];
  const pattern = new RegExp(`^arrhub-(.+)-${target}\\.tar\\.gz$`);
  const tarball = assets.find((asset) => pattern.test(asset.name));
  const version = tarball && pattern.exec(tarball.name)?.[1];
  if (!tarball || version === undefined) {
    throw new Error(`The latest release has no arrhub-<version>-${target}.tar.gz.`);
  }
  const sums =
    assets.find((asset) => asset.name === `${tarball.name}.sha256`) ??
    assets.find((asset) => asset.name === 'SHA256SUMS');
  if (!sums) {
    throw new Error(`The latest release has no SHA256SUMS, so ${tarball.name} can't be checked.`);
  }
  const sumsResponse = await fetch(sums.browser_download_url, {
    headers: { 'user-agent': headers['user-agent'] },
    signal: AbortSignal.timeout(15_000),
  });
  if (!sumsResponse.ok) {
    throw new Error(`${sums.name} answered ${String(sumsResponse.status)}.`);
  }
  const text = await sumsResponse.text();
  // A <file>.sha256 may hold the bare hash.
  const sha256 =
    parseChecksums(text, tarball.name) ??
    (/^[a-f\d]{64}$/i.test(text.trim()) ? text.trim().toLowerCase() : undefined);
  if (sha256 === undefined) throw new Error(`${sums.name} doesn't list ${tarball.name}.`);
  return { version, file: tarball.name, url: tarball.browser_download_url, sha256 };
};
