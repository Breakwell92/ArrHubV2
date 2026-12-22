import type { NetworkInterfaceInfo } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeQbittorrent } from '../testing/fake-server.js';
import { throwawayUrl } from '../testing/throwaway.js';
import { isThisMachine, QbittorrentVpnCheck, type VpnCheckOptions } from './check.js';
import type { LocalInterfaces } from './judge.js';

const servers: FakeQbittorrent[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});

const address = (value: string): NetworkInterfaceInfo => ({
  address: value,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${value}/24`,
});

const withWg0: LocalInterfaces = { eth0: [address('192.168.1.5')], wg0: [address('10.2.0.2')] };
const withoutWg0: LocalInterfaces = { eth0: [address('192.168.1.5')] };

async function setUp(bound: string, options: Partial<VpnCheckOptions> = {}) {
  const server = new FakeQbittorrent('5.3.1');
  servers.push(server);
  const baseUrl = throwawayUrl(await server.start());
  server.preferences.current_network_interface = bound;
  server.interfaces = ['lo', 'eth0', 'wg0'];
  const { username, password } = server;
  const vpn = new QbittorrentVpnCheck({
    baseUrl,
    username,
    password,
    localInterfaces: () => withWg0,
    ...options,
  });
  return { server, vpn };
}

describe('the VPN check against qBittorrent', () => {
  it('passes when bound to the interface and it is up here', async () => {
    const { vpn } = await setUp('wg0');
    expect(await vpn.check('wg0')).toEqual({
      ok: true,
      message: 'qBittorrent is bound to wg0, and it is up',
      checkedHere: true,
    });
  });

  it('fails when not bound to any interface', async () => {
    const { vpn } = await setUp('');
    expect(await vpn.check('wg0')).toMatchObject({ ok: false, problem: 'not_bound' });
  });

  it('fails when bound to another interface', async () => {
    const { vpn } = await setUp('eth0');
    expect(await vpn.check('wg0')).toEqual({
      ok: false,
      problem: 'other_interface',
      message: 'qBittorrent is bound to eth0, not wg0',
      checkedHere: true,
    });
  });

  it('fails when qBittorrent says the interface is down', async () => {
    const { server, vpn } = await setUp('wg0');
    server.interfaces = ['lo', 'eth0'];
    expect(await vpn.check('wg0')).toEqual({
      ok: false,
      problem: 'down',
      message: 'wg0 is down where qBittorrent runs',
      checkedHere: true,
    });
  });

  it('fails when the interface is down on this machine', async () => {
    const { vpn } = await setUp('wg0', { localInterfaces: () => withoutWg0 });
    expect(await vpn.check('wg0')).toMatchObject({
      ok: false,
      problem: 'down',
      message: 'wg0 is down on this machine',
    });
  });

  it('trusts qBittorrent, and says so, when it runs elsewhere', async () => {
    const { vpn } = await setUp('wg0', { sameMachine: false, localInterfaces: () => withoutWg0 });
    expect(await vpn.check('wg0')).toMatchObject({ ok: true, checkedHere: false });
    expect((await vpn.check('wg0')).message).toContain("can't see that machine's interfaces");
  });

  it('looks for the interface here when qBittorrent is reached here and not in a container', async () => {
    // throwawayUrl is on 127.0.0.1, so qBittorrent counts as on this machine.
    const { vpn } = await setUp('wg0', { inContainer: false, localInterfaces: () => withoutWg0 });
    expect(await vpn.check('wg0')).toEqual({
      ok: false,
      problem: 'down',
      message: 'wg0 is down on this machine',
      checkedHere: true,
    });
  });

  it("trusts qBittorrent's own interface list when it runs in a container", async () => {
    const { server, vpn } = await setUp('wg0', {
      inContainer: true,
      localInterfaces: () => withoutWg0,
    });
    expect(await vpn.check('wg0')).toEqual({
      ok: true,
      message:
        "qBittorrent is bound to wg0, and says it is up. ArrHub can't see the container's interfaces itself",
      checkedHere: false,
    });
    server.interfaces = ['lo', 'eth0'];
    expect(await vpn.check('wg0')).toMatchObject({ ok: false, problem: 'down' });
  });

  it('ignores sameMachine when qBittorrent runs in a container', async () => {
    const { vpn } = await setUp('wg0', {
      inContainer: true,
      sameMachine: true,
      localInterfaces: () => withoutWg0,
    });
    expect(await vpn.check('wg0')).toMatchObject({ ok: true, checkedHere: false });
  });

  it('refuses an address-only binding in a container, saying where', async () => {
    const { server, vpn } = await setUp('', { inContainer: true });
    Object.assign(server.preferences, { current_network_address: '10.2.0.2' });
    const result = await vpn.check('wg0');
    expect(result).toMatchObject({ ok: false, problem: 'address_only' });
    expect(result.message).toContain('in a container');
  });

  it('checks an address-only binding here, and refuses it elsewhere', async () => {
    const { server, vpn } = await setUp('');
    Object.assign(server.preferences, { current_network_address: '10.2.0.2' });
    expect(await vpn.check('wg0')).toMatchObject({ ok: true });
    expect(await vpn.check('eth0')).toMatchObject({ ok: false, problem: 'other_interface' });

    const { server: remote, vpn: elsewhere } = await setUp('', { sameMachine: false });
    Object.assign(remote.preferences, { current_network_address: '10.2.0.2' });
    expect(await elsewhere.check('wg0')).toMatchObject({ ok: false, problem: 'address_only' });
  });

  it('fails without the password when qBittorrent refuses it', async () => {
    const { vpn } = await setUp('wg0', { password: 'wrong' });
    const result = await vpn.check('wg0');
    expect(result).toMatchObject({ ok: false, problem: 'unreachable' });
    expect(result.message).toContain('refused');
    expect(result.message).not.toContain('wrong');
  });

  it('fails when qBittorrent does not answer', async () => {
    const { server, vpn } = await setUp('wg0');
    await server.stop();
    expect(await vpn.check('wg0')).toMatchObject({ ok: false, problem: 'unreachable' });
  });
});

describe('isThisMachine', () => {
  it('knows loopback and its own addresses', () => {
    expect(isThisMachine('127.0.0.1', {})).toBe(true);
    expect(isThisMachine('[::1]', {})).toBe(true);
    expect(isThisMachine('LOCALHOST', {})).toBe(true);
    expect(isThisMachine('192.168.1.5', withWg0)).toBe(true);
    expect(isThisMachine('192.168.1.9', withWg0)).toBe(false);
  });
});
