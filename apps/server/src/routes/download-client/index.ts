import { downloadClientRoutes } from '@arrhub/contracts';
import type { CheckResult } from '@arrhub/contracts';
import { QbittorrentClient, QbittorrentVpnCheck } from '@arrhub/download-qbittorrent';
import { defineFeature } from '../../app/feature.js';
import { attentionListOf } from '../attention/list.js';
import type { Feature } from '../../app/feature.js';
import { DownloadClientChecks, reasonOf } from './checks.js';
import type { Connect, Connection } from './checks.js';
import { applyUpdate, unsetConfig } from './settings.js';

const everyMs = 5 * 60_000;

const connectQbittorrent: Connect = (settings) => ({
  client: new QbittorrentClient(settings),
  vpn: new QbittorrentVpnCheck(settings),
});

/** Tests a connection that may not be saved. */
const testConnection = async (
  { client, vpn }: Connection,
  vpnInterface: string | undefined,
  signal: AbortSignal,
): Promise<CheckResult> => {
  try {
    await client.test({ signal });
  } catch (error) {
    return { ok: false, message: reasonOf(error) };
  }
  if (vpnInterface === undefined) return { ok: true, message: 'Connected to qBittorrent' };
  const { ok, message } = await vpn.check(vpnInterface, { signal });
  return { ok, message: `Connected to qBittorrent. ${message}` };
};

/** The download client's settings and its checks. `connect` is for tests. */
export const createDownloadClientFeature = (connect: Connect = connectQbittorrent): Feature =>
  defineFeature(({ route, app, database, registry, events, jobs, log }) => {
    const attention = attentionListOf({ app, database, events, registry, log });
    const checks = new DownloadClientChecks({
      database,
      registry,
      events,
      log,
      connect,
      attention,
    });
    checks.reload();
    app.decorate('downloadClientChecks', checks);
    jobs.every(everyMs, {
      name: 'download-client.check',
      run: ({ signal }) => checks.refresh({ signal }),
    });

    route(downloadClientRoutes.get).handle(() => database.downloadClient.get() ?? unsetConfig());

    route(downloadClientRoutes.update).handle(({ body }) => {
      const saved = database.downloadClient.save(applyUpdate(database.downloadClient.get(), body));
      checks.reload();
      return saved;
    });

    route(downloadClientRoutes.test).handle(async ({ body }) => {
      const { password, ...input } = applyUpdate(database.downloadClient.get(), body);
      const connection = connect({
        baseUrl: input.baseUrl,
        username: input.username,
        // Left out means the stored one, which `applyUpdate` only keeps for the same address.
        password:
          password === undefined ? database.downloadClient.getPassword() : (password ?? undefined),
        inContainer: input.inContainer ?? false,
      });
      return testConnection(connection, input.vpnInterface, AbortSignal.timeout(30_000));
    });
  });

export default createDownloadClientFeature();
