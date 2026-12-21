import { describe, expect, it } from 'vitest';
import { findRelease, parseChecksums, releaseTarget } from './release.js';
import { fakeFetch, json } from './testing/fakes.js';

const latest = 'https://api.github.com/repos/Breakwell92/ArrHubV2/releases/latest';
const hash = 'a'.repeat(64);
const asset = (name: string) => ({
  name,
  browser_download_url: `https://github.com/Breakwell92/ArrHubV2/releases/download/v0.3.0/${name}`,
});

describe('releaseTarget', () => {
  it('maps this computer to a tarball', () => {
    expect(releaseTarget('win32', 'x64')).toBe('win-x64');
    expect(releaseTarget('win32', 'arm64')).toBe('win-x64');
    expect(releaseTarget('linux', 'x64')).toBe('linux-x64');
    expect(releaseTarget('linux', 'arm64')).toBeUndefined();
    expect(releaseTarget('darwin', 'arm64')).toBeUndefined();
  });
});

describe('parseChecksums', () => {
  it('reads sha256sum output', () => {
    const text = `${'b'.repeat(64)}  arrhub-v0.3.0-linux-x64.tar.gz\r\n${hash.toUpperCase()} *arrhub-v0.3.0-win-x64.tar.gz\n`;
    expect(parseChecksums(text, 'arrhub-v0.3.0-win-x64.tar.gz')).toBe(hash);
    expect(parseChecksums(text, 'arrhub-v0.3.0-linux-x64.tar.gz')).toBe('b'.repeat(64));
    expect(parseChecksums(text, 'other.tar.gz')).toBeUndefined();
  });
});

describe('findRelease', () => {
  it('finds the tarball and its checksum in SHA256SUMS', async () => {
    const { fetch } = fakeFetch({
      [latest]: json({
        assets: [
          asset('arrhub-v0.3.0-linux-x64.tar.gz'),
          asset('arrhub-v0.3.0-win-x64.tar.gz'),
          asset('SHA256SUMS'),
        ],
      }),
      [asset('SHA256SUMS').browser_download_url]: new Response(
        `${hash}  arrhub-v0.3.0-win-x64.tar.gz\n`,
      ),
    });
    expect(await findRelease(fetch, 'win-x64')).toEqual({
      version: 'v0.3.0',
      file: 'arrhub-v0.3.0-win-x64.tar.gz',
      url: asset('arrhub-v0.3.0-win-x64.tar.gz').browser_download_url,
      sha256: hash,
    });
  });

  it('reads a bare hash from <tarball>.sha256', async () => {
    const { fetch } = fakeFetch({
      [latest]: json({
        assets: [
          asset('arrhub-v0.3.0-linux-x64.tar.gz'),
          asset('arrhub-v0.3.0-linux-x64.tar.gz.sha256'),
        ],
      }),
      [asset('arrhub-v0.3.0-linux-x64.tar.gz.sha256').browser_download_url]: new Response(
        `${hash}\n`,
      ),
    });
    expect((await findRelease(fetch, 'linux-x64')).sha256).toBe(hash);
  });

  it('refuses a release without a checksum', async () => {
    const { fetch } = fakeFetch({
      [latest]: json({ assets: [asset('arrhub-v0.3.0-win-x64.tar.gz')] }),
    });
    await expect(findRelease(fetch, 'win-x64')).rejects.toThrow(/no SHA256SUMS/);
  });

  it('refuses a checksum file that does not list the tarball', async () => {
    const { fetch } = fakeFetch({
      [latest]: json({ assets: [asset('arrhub-v0.3.0-win-x64.tar.gz'), asset('SHA256SUMS')] }),
      [asset('SHA256SUMS').browser_download_url]: new Response(`${hash}  something-else.tar.gz\n`),
    });
    await expect(findRelease(fetch, 'win-x64')).rejects.toThrow(/doesn't list/);
  });

  it('says when there is no release or no build for this system', async () => {
    await expect(
      findRelease(fakeFetch({ [latest]: json({}, 404) }).fetch, 'win-x64'),
    ).rejects.toThrow(/no published release/);
    const { fetch } = fakeFetch({
      [latest]: json({ assets: [asset('arrhub-v0.3.0-linux-x64.tar.gz')] }),
    });
    await expect(findRelease(fetch, 'win-x64')).rejects.toThrow(/no arrhub-<version>-win-x64/);
  });
});
