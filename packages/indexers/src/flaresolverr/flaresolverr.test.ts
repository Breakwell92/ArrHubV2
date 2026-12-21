import { PluginError } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { solve, unwrapJson } from './flaresolverr.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('unwrapJson', () => {
  it('takes JSON out of the pre a browser shows it in', () => {
    const page =
      '<html><head></head><body><pre style="x">{"a":"&lt;b&gt; &amp; c"}</pre></body></html>';
    expect(unwrapJson(page)).toBe('{"a":"<b> & c"}');
  });

  it('leaves other pages alone', () => {
    const page = '<html><body><pre>not json</pre></body></html>';
    expect(unwrapJson(page)).toBe(page);
    expect(unwrapJson('<html><body><table></table></body></html>')).toContain('<table>');
  });
});

describe('solve', () => {
  it('posts a form, and refuses any other body', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ status: 'ok', solution: { status: 200, response: 'hi' } })),
    );
    vi.stubGlobal('fetch', fetch);
    const form = { text: 'q=a+b', contentType: 'application/x-www-form-urlencoded' };
    const answer = await solve('http://solver.test/base', {
      url: 'https://site.test/',
      body: form,
    });
    expect(new TextDecoder().decode(answer.body)).toBe('hi');
    expect(fetch.mock.calls[0]?.[0]).toEqual(new URL('http://solver.test/base/v1'));
    expect(JSON.parse(fetch.mock.calls[0]?.[1]?.body as string)).toMatchObject({
      cmd: 'request.post',
      postData: 'q=a+b',
    });

    const json = { text: '{}', contentType: 'application/json' };
    await expect(
      solve('http://solver.test', { url: 'https://site.test/', body: json }),
    ).rejects.toThrow('FlareSolverr can only send a form');
  });

  it("keeps the host's cookies and user agent, until Cloudflare's cookie ends", async () => {
    const answer = (cookies: object[], userAgent?: string) => {
      const solution = { status: 200, response: 'hi', cookies, userAgent };
      vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ status: 'ok', solution })));
      return solve('http://solver.test', { url: 'https://www.site.test/x' });
    };
    const ends = Date.UTC(2030, 0, 1) / 1000;
    const solved = await answer(
      [
        { name: 'cf_clearance', value: 'c', domain: '.site.test', expires: ends },
        { name: 'id', value: '1', domain: 'www.site.test', expires: -1 },
        { name: 'ad', value: '2', domain: '.ads.test' },
      ],
      'Browser/1',
    );
    expect(solved.clearance).toEqual({
      hostname: 'www.site.test',
      cookie: 'cf_clearance=c; id=1',
      userAgent: 'Browser/1',
      expiresAt: ends * 1000,
    });

    const session = await answer([{ name: 'id', value: '1', expires: -1 }], 'Browser/1');
    expect(session.clearance?.expiresAt).toBeGreaterThan(Date.now() + 25 * 60_000);
    expect((await answer([{ name: 'id', value: '1' }])).clearance).toBeUndefined();
    expect((await answer([], 'Browser/1')).clearance).toBeUndefined();
  });

  it('says when FlareSolverr cannot be reached, without the address', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed http://solver.test')));
    const error = await solve('http://solver.test', { url: 'https://site.test/' }).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(PluginError);
    expect(error).toMatchObject({
      kind: 'unreachable',
      message: 'could not reach FlareSolverr: the connection failed',
    });
  });
});
