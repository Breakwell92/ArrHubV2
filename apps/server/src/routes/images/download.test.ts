import { describe, expect, it, vi } from 'vitest';
import { DownloadError, downloadImage, maxRedirects } from './download.js';
import { redirectsOf } from './image-address.js';

const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(24, 1)]);
const group = 'b1392450-e666-3926-a536-22c65f834433';
const cover = new URL(`https://coverartarchive.org/release-group/${group}/front-500`);
const archive = `https://archive.org/download/mbid-${group}/mbid-${group}-1_thumb500.jpg`;
const mirror = `https://ia800505.us.archive.org/3/items/mbid-${group}/mbid-${group}-1_thumb500.jpg`;

const image = () => new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } });
const redirect = (location: string, status = 307) =>
  new Response(null, { status, headers: { location } });

/** A fetch that gives each answer in turn. */
const fakeFetch = (...answers: Response[]) =>
  vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>(() => {
    const answer = answers.shift();
    return answer ? Promise.resolve(answer) : Promise.reject(new TypeError('fetch failed'));
  });

const download = (url: URL, fetch: ReturnType<typeof fakeFetch>) =>
  downloadImage(
    url,
    AbortSignal.timeout(5000),
    fetch as unknown as typeof globalThis.fetch,
    redirectsOf(url),
  );

describe('downloadImage redirects', () => {
  it('follows the Cover Art Archive to the Internet Archive', async () => {
    const fetch = fakeFetch(redirect(archive), redirect(mirror, 302), image());
    const result = await download(cover, fetch);
    expect(result.type).toBe('image/png');
    expect(result.bytes.equals(png)).toBe(true);
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([cover.href, archive, mirror]);
    for (const [, init] of fetch.mock.calls) expect(init).toMatchObject({ redirect: 'manual' });
  });

  it('follows a relative redirect on the Internet Archive', async () => {
    const fetch = fakeFetch(redirect(archive), redirect('/download/elsewhere.jpg'), image());
    await download(cover, fetch);
    expect(fetch.mock.calls[2]?.[0].href).toBe('https://archive.org/download/elsewhere.jpg');
  });

  it(`follows ${String(maxRedirects)} redirects, and no more`, async () => {
    const hops = Array.from({ length: maxRedirects }, () => redirect(archive));
    await expect(download(cover, fakeFetch(...hops, image()))).resolves.toBeDefined();
    const fetch = fakeFetch(...hops, redirect(archive), image());
    await expect(download(cover, fetch)).rejects.toThrow('redirected too many times');
    expect(fetch).toHaveBeenCalledTimes(maxRedirects + 1);
  });

  it.each([
    ['another host', 'https://example.com/a.jpg'],
    ['a look-alike host', 'https://archive.org.evil.example/a.jpg'],
    ['a host ending in the same letters', 'https://notarchive.org/a.jpg'],
    ['http', `http://archive.org/download/a.jpg`],
    ['another port', 'https://archive.org:8443/a.jpg'],
    ['a user name', 'https://user@archive.org/a.jpg'],
    ['the loopback address', 'https://127.0.0.1/a.jpg'],
    ['a private address', 'https://10.0.0.1/a.jpg'],
    ['the IPv6 loopback address', 'https://[::1]/a.jpg'],
    ['localhost', 'https://localhost/a.jpg'],
    ['a file', 'file:///etc/passwd'],
    ['the Cover Art Archive again', cover.href],
    ['nowhere', ''],
    ['an address that is not one', 'https://[nope'],
  ])('refuses a redirect to %s', async (_name, location) => {
    const fetch = fakeFetch(redirect(location), image());
    const error = await download(cover, fetch).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DownloadError);
    expect((error as Error).message).not.toContain(location || 'nothing');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses a redirect that leads off the Internet Archive after a hop', async () => {
    const fetch = fakeFetch(redirect(archive), redirect('https://169.254.169.254/latest'));
    await expect(download(cover, fetch)).rejects.toThrow(DownloadError);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('lets other providers refuse every redirect, as before', async () => {
    const poster = new URL('https://image.tmdb.org/t/p/w500/a.jpg');
    expect(redirectsOf(poster)).toBeUndefined();
    expect(redirectsOf(new URL('https://s4.anilist.co/file/a.jpg'))).toBeUndefined();
    expect(redirectsOf(new URL('http://coverartarchive.org/release/a/front'))).toBeUndefined();
    const fetch = fakeFetch(redirect(archive));
    await expect(download(poster, fetch)).rejects.toThrow(DownloadError);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
  });
});
