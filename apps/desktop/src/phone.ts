// "Open on a phone": a QR code of the server's address, so a phone's camera opens the web UI.
//
// STUB: this is not pairing. Device pairing and sign-in are deferred, so the code holds only the
// address and gives the phone no token. When pairing lands (packages/access), this should show the
// server's pairing QR from its API instead.
import QRCode from 'qrcode';
import type { Settings } from '@arrhub/contracts';
import type { Fetch } from './server.js';

export interface PhoneAddress {
  url: string;
  /** Where the address came from: the server's settings, or the address this app uses. */
  source: 'tailscale' | 'lan' | 'this-app';
}

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
export const isLoopback = (url: string) => loopback.has(new URL(url).hostname);

/**
 * The best address for a phone: the Tailscale one from Settings, which works from anywhere, then
 * the home network one, then the address this app uses.
 */
export const phoneAddress = async (fetch: Fetch, serverUrl: string): Promise<PhoneAddress> => {
  try {
    const response = await fetch(`${serverUrl}/api/settings`, {
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const { addresses } = (await response.json()) as Pick<Settings, 'addresses'>;
      if (addresses.tailscale) return { url: addresses.tailscale, source: 'tailscale' };
      if (addresses.lan) return { url: addresses.lan, source: 'lan' };
    }
  } catch {
    // Unreachable, or a sign-in is needed. The address this app uses is the fallback.
  }
  return { url: serverUrl, source: 'this-app' };
};

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);

/** A small page with the QR code, shown in its own window. */
export const phonePageHtml = async (address: PhoneAddress): Promise<string> => {
  const svg = await QRCode.toString(address.url, { type: 'svg', margin: 2, width: 260 });
  const note =
    address.source === 'this-app' && isLoopback(address.url)
      ? 'This address only works on this computer. Add the home network or Tailscale address in Settings &gt; System, then try again.'
      : address.source === 'tailscale'
        ? 'The phone needs Tailscale switched on.'
        : 'The phone needs to be on the same network.';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>Open ArrHub on a phone</title>
<style>
  body { font: 14px system-ui, sans-serif; margin: 0; padding: 24px; text-align: center; color: #111; background: #fff; }
  @media (prefers-color-scheme: dark) { body { color: #eee; background: #18181b; } .qr { background: #fff; } }
  .qr { display: inline-block; padding: 8px; border-radius: 8px; }
  code { word-break: break-all; }
  .stub { margin-top: 16px; font-size: 12px; opacity: .7; }
</style>
</head>
<body>
  <h1 style="font-size:18px;margin:0 0 12px">Open ArrHub on a phone</h1>
  <div class="qr">${svg}</div>
  <p>Scan with the phone's camera to open <code>${escape(address.url)}</code>.</p>
  <p>${note}</p>
  <p class="stub">This is only the address. Pairing a phone so it stays signed in comes later.</p>
</body>
</html>`;
};
