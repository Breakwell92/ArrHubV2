import { describe, expect, it } from 'vitest';
import { checkHealth, normaliseServerUrl, pageUrl, readServerView } from './server.js';
import { fakeFetch, healthy, json } from './testing/fakes.js';

const url = 'http://nas:4848';

const status = {
  version: '0.3.0',
  startedAt: '2026-12-21T10:00:00.000Z',
  ai: { inUse: 'none' },
  disks: [{ path: '/srv/media', freeBytes: 1, totalBytes: 100, low: true }],
  tools: { ffmpeg: { ok: true }, ffprobe: { ok: false } },
  downloadClient: { ok: false, message: "qBittorrent doesn't answer" },
};

describe('normaliseServerUrl', () => {
  it.each([
    ['nas:4848', 'http://nas:4848'],
    ['  192.168.1.10:4848/library?x=1 ', 'http://192.168.1.10:4848'],
    ['https://arrhub.tail1234.ts.net/', 'https://arrhub.tail1234.ts.net'],
    ['HTTP://Localhost:4848', 'http://localhost:4848'],
  ])('reads %j as %s', (input, expected) => {
    expect(normaliseServerUrl(input)).toBe(expected);
  });

  it.each(['', '   ', 'file:///etc/passwd', 'ftp://nas', 'http://user:pass@nas:4848', 'http://'])(
    'refuses %j',
    (input) => {
      expect(normaliseServerUrl(input)).toBeUndefined();
    },
  );
});

describe('checkHealth', () => {
  it('passes when /api/health says ok', async () => {
    const { fetch, calls } = fakeFetch({ [`${url}/api/health`]: healthy() });
    expect(await checkHealth(fetch, url)).toEqual({ ok: true });
    expect(calls).toEqual([`${url}/api/health`]);
  });

  it('says why it fails', async () => {
    const cases = [
      [fakeFetch({}).fetch, 'Nothing answers'],
      [fakeFetch({ [`${url}/api/health`]: json({}, 404) }).fetch, 'answered 404'],
      [fakeFetch({ [`${url}/api/health`]: new Response('<html>') }).fetch, 'not as an ArrHub'],
      [fakeFetch({ [`${url}/api/health`]: json({ status: 'up' }) }).fetch, 'not as an ArrHub'],
    ] as const;
    for (const [fetch, message] of cases) {
      const result = await checkHealth(fetch, url);
      expect(result.ok).toBe(false);
      expect(result.ok ? '' : result.message).toContain(message);
    }
  });
});

describe('readServerView', () => {
  it('reads the version and the failed checks', async () => {
    const { fetch } = fakeFetch({
      [`${url}/api/health`]: healthy(),
      [`${url}/api/system/status`]: json(status),
    });
    expect(await readServerView(fetch, url)).toEqual({
      state: 'running',
      version: '0.3.0',
      problems: [
        "qBittorrent doesn't answer",
        "ffprobe isn't working",
        '/srv/media is low on space',
      ],
    });
  });

  it('is unreachable when health fails', async () => {
    expect(await readServerView(fakeFetch({}).fetch, url)).toEqual({
      state: 'unreachable',
      problems: [],
    });
  });

  it('notes a sign-in when status needs one', async () => {
    const { fetch } = fakeFetch({
      [`${url}/api/health`]: healthy(),
      [`${url}/api/system/status`]: json({ error: 'unauthorised' }, 401),
    });
    expect(await readServerView(fetch, url)).toEqual({
      state: 'running',
      problems: [],
      signInNeeded: true,
    });
  });

  it('is still running when status fails', async () => {
    const { fetch } = fakeFetch({
      [`${url}/api/health`]: healthy(),
      [`${url}/api/system/status`]: new Error('reset'),
    });
    expect(await readServerView(fetch, url)).toEqual({ state: 'running', problems: [] });
  });
});

describe('pageUrl', () => {
  it('links to the web UI screens adopt mode uses', () => {
    expect(pageUrl(url, 'home')).toBe('http://nas:4848/');
    expect(pageUrl(url, 'downloadClient')).toBe('http://nas:4848/settings/download-client');
    expect(pageUrl(url, 'arrImport')).toBe('http://nas:4848/settings/import');
  });
});
