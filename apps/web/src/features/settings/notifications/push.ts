import type { CheckResult, PushAlert, PushSubscriptionInput } from '@arrhub/contracts';
import { api } from '@/api';

/**
 * Whether this browser can get notifications as it is opened now:
 * - `https`: it could at an https address.
 * - `home-screen`: an iPhone or iPad allows them only for an app on the home screen.
 */
export type PushSupport = 'ready' | 'https' | 'home-screen' | 'unsupported';

const isAppleMobile = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  // An iPad says it is a Mac, but no Mac has a touch screen.
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

export const pushSupport = (): PushSupport => {
  if (!window.isSecureContext) return 'https';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
    return 'ready';
  }
  return isAppleMobile() ? 'home-screen' : 'unsupported';
};

/** A reason to show as it is. */
export class PushError extends Error {}

/** `ready` would wait forever on a page without a service worker, such as the dev server's. */
const activeWorker = async (): Promise<ServiceWorkerRegistration> => {
  const known = await navigator.serviceWorker.getRegistration();
  if (!known) throw new PushError("ArrHub isn't fully loaded yet. Reload the page and try again.");
  return navigator.serviceWorker.ready;
};

const toBase64Url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

const inputOf = (subscription: PushSubscription): PushSubscriptionInput => {
  const p256dh = subscription.getKey('p256dh');
  const auth = subscription.getKey('auth');
  if (!p256dh || !auth) throw new PushError('This browser gave no keys to encrypt with.');
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: toBase64Url(p256dh), auth: toBase64Url(auth) },
  };
};

const subscribe = async (
  { pushManager }: ServiceWorkerRegistration,
  publicKey: string,
): Promise<PushSubscription> => {
  try {
    return await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  } catch {
    throw new PushError(
      "This browser couldn't reach its notification service. Check that it is online and that its settings allow push messages.",
    );
  }
};

const currentSubscription = async (): Promise<PushSubscription | null> => {
  if (pushSupport() !== 'ready' || Notification.permission !== 'granted') return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
};

/**
 * The alerts this browser gets, or undefined when notifications are off. It also tells the server
 * about the browser again, so one the server lost, as after a restore, works again.
 */
export const refreshPush = async (): Promise<PushAlert[] | undefined> => {
  let subscription = await currentSubscription();
  if (!subscription) return undefined;
  const { publicKey } = await api.push.getConfig();
  const usedKey = subscription.options.applicationServerKey;
  // The server has a new key, and the push service would refuse it for the old subscription.
  if (usedKey && toBase64Url(usedKey) !== publicKey) {
    await subscription.unsubscribe();
    subscription = await subscribe(await activeWorker(), publicKey);
  }
  return (await api.push.save({ body: inputOf(subscription) })).alerts;
};

/** Asks for permission, so call it from a press. Resolves with the alerts that are on. */
export const turnOnPush = async (): Promise<PushAlert[]> => {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') {
    throw new PushError(
      "Notifications are blocked for ArrHub. Allow them in this browser's or phone's settings, then try again.",
    );
  }
  if (permission !== 'granted') throw new PushError('Notifications were not allowed.');
  const registration = await activeWorker();
  const { publicKey } = await api.push.getConfig();
  // One left from another key would make subscribing fail.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  const subscription = await subscribe(registration, publicKey);
  try {
    return (await api.push.save({ body: inputOf(subscription) })).alerts;
  } catch (error) {
    // Otherwise the browser is subscribed, while the server doesn't know it.
    await subscription.unsubscribe();
    throw error;
  }
};

export const choosePushAlerts = async (alerts: PushAlert[]): Promise<PushAlert[]> => {
  const subscription = await currentSubscription();
  if (!subscription) throw new PushError('Notifications are off on this device.');
  return (await api.push.save({ body: { ...inputOf(subscription), alerts } })).alerts;
};

export const turnOffPush = async (): Promise<void> => {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await subscription.unsubscribe();
  // If this fails, the server forgets the browser when the push service says it is gone.
  await api.push.remove({ body: { endpoint: subscription.endpoint } }).catch(() => undefined);
};

export const testPush = async (): Promise<CheckResult> => {
  const subscription = await currentSubscription();
  if (!subscription) throw new PushError('Notifications are off on this device.');
  return api.push.test({ body: { endpoint: subscription.endpoint } });
};
