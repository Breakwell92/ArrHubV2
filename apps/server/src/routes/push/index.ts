import { pushAlerts, pushRoutes } from '@arrhub/contracts';
import type {
  AttentionEntry,
  AttentionItemId,
  DownloadItemId,
  ImportResult,
  PushMessage,
  TitleRequestId,
} from '@arrhub/contracts';
import type { StoredPushSubscription } from '@arrhub/db';
import type { FastifyRequest } from 'fastify';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import {
  attentionAlerts,
  finishedAlerts,
  finishedAlertsForAskers,
  isWorthAlert,
  requestAlerts,
} from './messages.js';
import type { Alert } from './messages.js';
import { pushKeysOf, sendPush } from './sender.js';
import type { SendResult } from './sender.js';

export interface PushOptions {
  /** For tests: how push services are reached. */
  fetch?: typeof fetch;
  /** What happens within this time is told together, so a season isn't ten notifications. */
  batchMs?: number;
}

const testMessage: PushMessage = {
  title: 'ArrHub',
  body: 'Notifications work on this device',
  tag: 'test',
  path: '/settings/notifications',
};

const deviceOf = ({ caller }: FastifyRequest) =>
  caller?.kind === 'device' ? caller.device.id : undefined;

/**
 * Notifications on phones and browsers, over Web Push. Off until a browser turns them on. Each one
 * is encrypted for its browser, so the push service that carries it can't read it.
 */
export const createPushFeature = ({
  fetch: fetcher = fetch,
  batchMs = 10_000,
}: PushOptions = {}): Feature =>
  defineFeature(({ route, app, database, events, log }) => {
    const keys = pushKeysOf(database);
    const { pushSubscriptions } = database;

    const send = async (
      subscription: StoredPushSubscription,
      message: PushMessage,
    ): Promise<SendResult> => {
      const result = await sendPush(subscription, message, keys, fetcher);
      const service = new URL(subscription.endpoint).hostname;
      if (result.status === 'gone') {
        pushSubscriptions.delete(subscription.endpoint);
        log.info({ service }, 'a browser no longer takes notifications, so it was forgotten');
      } else if (result.status === 'failed') {
        log.warn({ service, reason: result.reason }, 'a notification could not be sent');
      }
      return result;
    };

    /** The caller's own subscription. One of another signed-in device is as good as absent. */
    const ownOf = (endpoint: string, request: FastifyRequest) => {
      const found = pushSubscriptions.get(endpoint);
      const caller = deviceOf(request);
      const own =
        caller === undefined || found?.deviceId === undefined || found.deviceId === caller;
      return own ? found : undefined;
    };

    route(pushRoutes.getConfig).handle(() => ({ publicKey: keys.publicKey }));

    route(pushRoutes.save).handle(({ body: { alerts: chosen, ...subscription } }, request) => {
      const alerts = [
        ...new Set(chosen ?? ownOf(subscription.endpoint, request)?.alerts ?? pushAlerts),
      ];
      const deviceId = deviceOf(request);
      pushSubscriptions.save({ ...subscription, alerts, ...(deviceId && { deviceId }) });
      return { alerts };
    });

    route(pushRoutes.remove).handle(({ body: { endpoint } }, request) => {
      if (ownOf(endpoint, request)) pushSubscriptions.delete(endpoint);
    });

    route(pushRoutes.test).handle(async ({ body: { endpoint } }, request) => {
      const subscription =
        ownOf(endpoint, request) ?? fail(404, 'Notifications are off on this device');
      const result = await send(subscription, testMessage);
      if (result.status === 'sent') return { ok: true };
      return {
        ok: false,
        message:
          result.status === 'gone'
            ? 'This browser no longer takes notifications. Turn them off and on again.'
            : `The push service didn't take it: ${result.reason}`,
      };
    });

    let imported: ImportResult[] = [];
    let failed: ImportResult[] = [];
    let items = new Map<AttentionItemId, AttentionEntry>();
    let requests = new Set<TitleRequestId>();
    // A failed import is tried again every hour, and fails again. Once is enough.
    const toldFailed = new Set<DownloadItemId>();
    let timer: NodeJS.Timeout | undefined;
    let running: Promise<void> = Promise.resolve();

    const tell = async (alerts: readonly Alert[]) => {
      for (const { kind, to, message } of alerts) {
        // A member hears only what is for them. Everything else is for admins.
        const theirs = pushSubscriptions
          .listFor(kind)
          .filter(({ member }) =>
            to === undefined ? (member?.role ?? 'admin') === 'admin' : member?.id === to,
          )
          // An admin who also asked hears it once, as an admin.
          .filter(
            ({ member }) => !(to && kind === 'download_finished' && member?.role === 'admin'),
          );
        await Promise.all(theirs.map((one) => send(one, message)));
      }
    };
    const flush = () => {
      timer = undefined;
      const now = { imported, failed, items: [...items.values()], requests: [...requests] };
      imported = [];
      failed = [];
      items = new Map();
      requests = new Set();
      const open = now.items.filter(({ id }) => database.attention.get(id)?.resolved === false);
      const alerts = [
        ...finishedAlerts(database, now.imported),
        ...finishedAlertsForAskers(database, now.imported),
        ...requestAlerts(now.requests.flatMap((id) => database.titleRequests.get(id) ?? [])),
        ...attentionAlerts(database, open, now.failed),
      ];
      running = running
        .then(() => tell(alerts))
        .catch((error: unknown) => {
          log.error({ err: error }, 'sending notifications failed');
        });
    };
    const soon = () => {
      timer ??= setTimeout(() => {
        try {
          flush();
        } catch (error) {
          log.error({ err: error }, 'writing notifications failed');
        }
      }, batchMs);
      timer.unref();
    };

    const unsubscribe = events.subscribe(({ event }) => {
      if (event.type === 'import_done') {
        const { result } = event;
        if (result.status === 'imported') {
          toldFailed.delete(result.downloadItemId);
          imported.push(result);
        } else if (result.status === 'failed' && !toldFailed.has(result.downloadItemId)) {
          toldFailed.add(result.downloadItemId);
          failed.push(result);
        } else return;
        soon();
      } else if (event.type === 'request_changed') {
        requests.add(event.requestId);
        soon();
      } else if (event.type === 'attention_added') {
        const { item } = event;
        // The same open item comes again whenever it is refreshed.
        if (item.createdAt !== item.updatedAt || !isWorthAlert(item.kind)) return;
        items.set(item.id, item);
        soon();
      }
    });
    app.addHook('onClose', async () => {
      unsubscribe();
      clearTimeout(timer);
      await running;
    });
  });

export default createPushFeature();
