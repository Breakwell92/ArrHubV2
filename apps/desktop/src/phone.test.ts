import { describe, expect, it } from 'vitest';
import { phoneAddress, phonePageHtml } from './phone.js';
import { fakeFetch, json } from './testing/fakes.js';

const server = 'http://127.0.0.1:4848';
const settings = `${server}/api/settings`;

describe('phoneAddress', () => {
  it('prefers the Tailscale address, then the home network one', async () => {
    const both = fakeFetch({
      [settings]: json({
        addresses: { lan: 'http://192.168.1.10:4848', tailscale: 'https://arrhub.tail.ts.net' },
      }),
    });
    expect(await phoneAddress(both.fetch, server)).toEqual({
      url: 'https://arrhub.tail.ts.net',
      source: 'tailscale',
    });
    const lan = fakeFetch({ [settings]: json({ addresses: { lan: 'http://192.168.1.10:4848' } }) });
    expect(await phoneAddress(lan.fetch, server)).toEqual({
      url: 'http://192.168.1.10:4848',
      source: 'lan',
    });
  });

  it("falls back to this app's address", async () => {
    for (const routes of [
      {},
      { [settings]: json({}, 401) },
      { [settings]: json({ addresses: {} }) },
    ]) {
      expect(await phoneAddress(fakeFetch(routes).fetch, server)).toEqual({
        url: server,
        source: 'this-app',
      });
    }
  });
});

describe('phonePageHtml', () => {
  it('shows a QR code and says it is not pairing', async () => {
    const html = await phonePageHtml({ url: 'https://arrhub.tail.ts.net', source: 'tailscale' });
    expect(html).toContain('<svg');
    expect(html).toContain('<code>https://arrhub.tail.ts.net</code>');
    expect(html).toContain('needs Tailscale');
    expect(html).toContain('Pairing a phone so it stays signed in comes later');
  });

  it('warns that a loopback address only works here', async () => {
    const html = await phonePageHtml({ url: server, source: 'this-app' });
    expect(html).toContain('only works on this computer');
  });

  it('escapes the address', async () => {
    const html = await phonePageHtml({ url: 'http://x/<b>"', source: 'lan' });
    expect(html).not.toContain('<b>"');
  });
});
