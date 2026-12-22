import { hostname, networkInterfaces } from 'node:os';
import { PluginError, type CallOptions } from '@arrhub/contracts';
import { z } from 'zod';
import { Session, type SessionOptions } from '../session.js';
import {
  judgeBinding,
  type LocalInterfaces,
  type QbittorrentBinding,
  type VpnCheck,
} from './judge.js';

export interface VpnCheckOptions extends SessionOptions {
  /** Default `os.networkInterfaces`. */
  localInterfaces?: () => LocalInterfaces;
  /** Whether qBittorrent runs on this machine. Worked out from `baseUrl` when left out. */
  sameMachine?: boolean;
  /**
   * qBittorrent runs in a container, such as behind a VPN container, so its interfaces aren't this
   * machine's even when it is reached on this machine. The check then trusts qBittorrent's own
   * list of interfaces, and `sameMachine` is ignored. Default false.
   */
  inContainer?: boolean;
}

const PreferencesSchema = z.object({
  current_network_interface: z.string(),
  current_network_address: z.string().optional(),
});
const InterfacesSchema = z.array(z.object({ name: z.string(), value: z.string() }));

/**
 * Checks that qBittorrent is bound to the VPN interface and that it is up. Keep one for as long as
 * the settings stay the same: it keeps its sign-in, and won't retry a refused password.
 */
export class QbittorrentVpnCheck {
  readonly #session: Session;
  readonly #localInterfaces: () => LocalInterfaces;
  readonly #sameMachine: boolean;
  readonly #inContainer: boolean;

  constructor(options: VpnCheckOptions) {
    this.#session = new Session(options);
    this.#localInterfaces = options.localInterfaces ?? networkInterfaces;
    this.#inContainer = options.inContainer ?? false;
    this.#sameMachine =
      !this.#inContainer &&
      (options.sameMachine ??
        isThisMachine(new URL(options.baseUrl).hostname, this.#localInterfaces()));
  }

  /** What qBittorrent says about its binding. */
  async readBinding(options?: CallOptions): Promise<QbittorrentBinding> {
    const signal = options?.signal;
    const preferences = await this.#session.json('app/preferences', PreferencesSchema, { signal });
    // This lists only the interfaces that have an address.
    const up = await this.#session.json('app/networkInterfaceList', InterfacesSchema, { signal });
    return {
      interfaceId: preferences.current_network_interface,
      address: preferences.current_network_address ?? '',
      up: up.map(({ name, value }) => ({ id: value, name })),
    };
  }

  /** Never throws, except when aborted: an unreachable qBittorrent fails the check. */
  async check(required: string, options?: CallOptions): Promise<VpnCheck> {
    let binding: QbittorrentBinding;
    try {
      binding = await this.readBinding(options);
    } catch (error) {
      options?.signal?.throwIfAborted();
      // A PluginError's message never holds a secret.
      const reason = error instanceof PluginError ? error.message : 'it did not answer properly';
      return {
        ok: false,
        problem: 'unreachable',
        message: `ArrHub could not check the VPN, because ${reason}`,
        checkedHere: false,
      };
    }
    return judgeBinding(
      required,
      binding,
      this.#sameMachine ? this.#localInterfaces() : undefined,
      this.#inContainer ? 'container' : 'another_machine',
    );
  }
}

/** Whether a host name or address in a URL is this machine. */
export function isThisMachine(host: string, local: LocalInterfaces): boolean {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (['localhost', '127.0.0.1', '::1'].includes(bare)) return true;
  if (bare === hostname().toLowerCase()) return true;
  return Object.values(local).some((infos) =>
    infos?.some((info) => info.address.toLowerCase() === bare),
  );
}
