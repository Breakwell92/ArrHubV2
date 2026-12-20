import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { judgeBinding, type QbittorrentBinding } from './judge.js';

const info = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/24`,
});

// On Windows qBittorrent names an interface by its GUID, and Node by the name people see.
const guid = '{3F2504E0-4F89-11D3-9A0C-0305E82C3301}';
const windows: QbittorrentBinding = {
  interfaceId: guid,
  address: '',
  up: [
    { id: guid, name: 'ProtonVPN' },
    { id: '{0000}', name: 'Ethernet' },
  ],
};

describe('judgeBinding on Windows', () => {
  it('accepts the name people see or the GUID', () => {
    const here = { ProtonVPN: [info('10.2.0.2')] };
    expect(judgeBinding('ProtonVPN', windows, here)).toMatchObject({ ok: true });
    expect(judgeBinding(guid, windows, here)).toMatchObject({ ok: true });
  });

  it('names the other interface by the name people see', () => {
    expect(judgeBinding('Ethernet', windows)).toMatchObject({
      ok: false,
      message: 'qBittorrent is bound to ProtonVPN, not Ethernet',
    });
  });

  it('finds an address-only binding on the GUID it is set to', () => {
    const binding = { ...windows, interfaceId: '', address: '10.2.0.2' };
    expect(judgeBinding(guid, binding, { ProtonVPN: [info('10.2.0.2')] })).toMatchObject({
      ok: true,
    });
  });
});

describe('judgeBinding with a bound address', () => {
  const binding: QbittorrentBinding = {
    interfaceId: 'wg0',
    address: '10.2.0.2',
    up: [{ id: 'wg0', name: 'wg0' }],
  };

  it('needs the interface to have the address', () => {
    expect(judgeBinding('wg0', binding, { wg0: [info('10.2.0.2')] })).toMatchObject({ ok: true });
    expect(judgeBinding('wg0', binding, { wg0: [info('10.2.0.9')] })).toMatchObject({
      ok: false,
      problem: 'down',
    });
  });

  it('takes 0.0.0.0 as any address', () => {
    const unbound = { ...binding, interfaceId: '', address: '0.0.0.0' };
    expect(judgeBinding('wg0', unbound)).toMatchObject({ ok: false, problem: 'not_bound' });
  });

  it('fails when no interface here has the address', () => {
    const only = { ...binding, interfaceId: '' };
    expect(judgeBinding('wg0', only, {})).toMatchObject({ ok: false, problem: 'down' });
  });
});
