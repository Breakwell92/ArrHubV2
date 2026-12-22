import type { PushMessage, PushSubscriptionInput } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { z } from 'zod';

// Backups seal the private key in it: see `secretSettings` in src/backup/secrets.ts.
export const pushSettingsKey = 'push';

const KeysSchema = z.object({ publicKey: z.string().min(1), privateKey: z.string().min(1) });
export type PushKeys = z.infer<typeof KeysSchema>;

/** Push services want an address for whoever runs the sender. This one says nothing about them. */
const subject = 'https://github.com/Breakwell92/ArrHubV2';

/** A phone that is off for longer than this misses the notification. */
const keepForSeconds = 24 * 60 * 60;
const timeoutMs = 15_000;

/**
 * The server's own key pair, made the first time. A backup restored without its passphrase has no
 * private key, so a new pair is made. Push services tie a subscription to the key it was made with,
 * so the old ones are dropped, and each browser subscribes again when ArrHub is next opened there.
 */
export const pushKeysOf = (database: Database): PushKeys => {
  const stored = KeysSchema.safeParse(database.settings.get(pushSettingsKey, z.unknown()));
  if (stored.success) return stored.data;
  const keys = generateVAPIDKeys();
  database.transaction(() => {
    database.pushSubscriptions.deleteAll();
    database.settings.set(pushSettingsKey, keys);
  });
  return keys;
};

/** `gone` when the browser no longer takes notifications, so it can be forgotten. */
export type SendResult =
  { status: 'sent' } | { status: 'gone' } | { status: 'failed'; reason: string };

/** Sends one browser a notification, encrypted so that only that browser can read it. */
export const sendPush = async (
  { endpoint, keys }: PushSubscriptionInput,
  message: PushMessage,
  vapid: PushKeys,
  fetcher: typeof fetch = fetch,
): Promise<SendResult> => {
  try {
    const { headers, body } = generateRequestDetails(
      { endpoint, keys },
      JSON.stringify(message),
      // High, as Android otherwise holds it back while the phone sleeps.
      { vapidDetails: { subject, ...vapid }, TTL: keepForSeconds, urgency: 'high' },
    );
    const response = await fetcher(endpoint, {
      method: 'POST',
      // fetch counts the length itself.
      headers: Object.entries(headers)
        .filter(([name]) => name !== 'Content-Length')
        .map(([name, value]): [string, string] => [name, String(value)]),
      body: new Uint8Array(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel();
    if (response.ok) return { status: 'sent' };
    if (response.status === 404 || response.status === 410) return { status: 'gone' };
    return { status: 'failed', reason: `it answered ${String(response.status)}` };
  } catch (error) {
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
};
