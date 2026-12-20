import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  CheckResult,
  DownloadClient,
  DownloadClientSettings,
  SystemStatus,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import type { VpnCheck } from '@arrhub/download-qbittorrent';
import type { FastifyBaseLogger } from 'fastify';
import type { EventBus } from '../../events/event-bus.js';
import type { Registry } from '../../registry/registry.js';
import { GuardedDownloadClient } from './guarded-client.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The download client and VPN checks. See `DownloadClientChecks`. */
    downloadClientChecks: DownloadClientChecks;
  }
}

/** One download client, and its VPN check, for one set of settings. */
export interface Connection {
  client: DownloadClient;
  vpn: { check: (required: string, options?: CallOptions) => Promise<VpnCheck> };
}

export type Connect = (settings: {
  baseUrl: string;
  username?: string | undefined;
  password?: string | undefined;
}) => Connection;

/** Names a failure without anything that could hold a secret. */
export const reasonOf = (error: unknown): string =>
  error instanceof PluginError ? error.message : 'qBittorrent did not answer properly';

const isServerVpnItem = ({ kind, titleId }: { kind: string; titleId?: unknown }) =>
  kind === 'vpn_check_failed' && titleId === undefined;

interface Dependencies {
  database: Database;
  registry: Registry;
  events: EventBus;
  log: FastifyBaseLogger;
  connect: Connect;
}

/**
 * Keeps the download client in the registry in step with its settings, checks the VPN before
 * grabs, and holds the latest results for the system status.
 */
export class DownloadClientChecks {
  #settings: DownloadClientSettings | undefined;
  #connection: Connection | undefined;
  #status: Pick<SystemStatus, 'downloadClient' | 'vpn'> = {};

  constructor(private readonly deps: Dependencies) {}

  /** Reads the settings again. Call after saving them. */
  reload(): void {
    const { database, registry, connect } = this.deps;
    this.#settings = database.downloadClient.get();
    this.#status = {};
    if (!this.#settings) {
      this.#connection = undefined;
      registry.downloadClient = undefined;
      return;
    }
    const { baseUrl, username } = this.#settings;
    this.#connection = connect({
      baseUrl,
      username,
      password: database.downloadClient.getPassword(),
    });
    registry.downloadClient = new GuardedDownloadClient(this.#connection.client, (options) =>
      this.beforeGrab(options),
    );
  }

  /** The latest results, for `GET /api/system/status`. Each is absent until it has run. */
  status(): Pick<SystemStatus, 'downloadClient' | 'vpn'> {
    return { ...this.#status };
  }

  /**
   * Call before sending a torrent, and send nothing unless it is ok. A failure is in the system
   * status and Needs attention. The client in the registry runs this itself before every add.
   */
  async beforeGrab(options?: CallOptions): Promise<CheckResult> {
    if (!this.#connection || !this.#settings) {
      return { ok: false, message: 'No download client is set up' };
    }
    const required = this.#settings.vpnInterface;
    if (required === undefined) return { ok: true };
    const result = await this.#connection.vpn.check(required, options);
    this.#record(result);
    return { ok: result.ok, message: result.message };
  }

  /** Tests the connection and the VPN, for the system status. Run by a job. */
  async refresh(options?: CallOptions): Promise<void> {
    if (!this.#connection) return;
    const connection = this.#connection;
    try {
      await connection.client.test(options);
      if (connection === this.#connection) this.#status.downloadClient = { ok: true };
    } catch (error) {
      options?.signal?.throwIfAborted();
      if (connection === this.#connection) {
        this.#status.downloadClient = { ok: false, message: reasonOf(error) };
      }
    }
    await this.beforeGrab(options);
  }

  #record(result: VpnCheck): void {
    const { database, events, log } = this.deps;
    this.#status.vpn = { ok: result.ok, message: result.message };
    const open = database.attention.listOpen().filter(isServerVpnItem);
    if (result.ok) {
      for (const item of open) {
        database.attention.resolve(item.id);
        events.publish({
          type: 'attention_resolved',
          attentionItemId: item.id,
          openCount: database.attention.countOpen(),
        });
      }
      return;
    }
    log.warn({ problem: result.problem }, result.message);
    const message = `${result.message}. ArrHub won't send qBittorrent anything until this is fixed`;
    const [current] = open;
    if (current) {
      if (current.message !== message) database.attention.update(current.id, { message });
      return;
    }
    const item = database.attention.create({ kind: 'vpn_check_failed', message, offers: [] });
    events.publish({
      type: 'attention_added',
      item: { ...item, releases: [] },
      openCount: database.attention.countOpen(),
    });
  }
}
