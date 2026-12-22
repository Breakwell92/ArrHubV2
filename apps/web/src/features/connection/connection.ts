import { computed, shallowRef, watch } from 'vue';
import { api } from '@/api';
import { livePaused } from '@/api/live-events';
import { isAdmin, loadSession, session } from '@/stores/session';
import { chooseOrigin, healthAnswers, whichAddress } from './addresses';
import type { Addresses } from './addresses';

const storageKey = 'arrhub.addresses';

const remembered = (): Addresses => {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Addresses | null;
    return { lan: saved?.lan, tailscale: saved?.tailscale };
  } catch {
    return {};
  }
};

/** The server's home and Tailscale addresses, as this browser last heard them. */
export const addresses = shallowRef<Addresses>(remembered());

/** Keeps the addresses, so the other one is known while this one is down. */
export const rememberAddresses = (next: Addresses) => {
  const { lan, tailscale } = next;
  addresses.value = { lan, tailscale };
  localStorage.setItem(storageKey, JSON.stringify({ lan, tailscale }));
};

/** Which address this page is open at. Undefined for any other address, where nothing switches. */
export const openAt = computed(() => whichAddress(window.location.origin, addresses.value));

export interface ConnectionOptions {
  answers?: (origin: string) => Promise<boolean>;
  /** Opens the page at another origin. */
  go?: (url: string) => void;
}

/**
 * Home first, Tailscale when away. When this page is at one of the server's addresses, it checks
 * on start, when the app is opened again, when the network comes back and when live updates stop.
 * If a better address answers, the same screen opens there.
 */
export const startConnection = ({
  answers = (origin) => healthAnswers(origin),
  go = (url) => {
    window.location.replace(url);
  },
}: ConnectionOptions = {}): (() => void) => {
  let running: Promise<void> | undefined;
  const check = () => {
    running ??= (async () => {
      const here = window.location;
      const target = await chooseOrigin(here.origin, addresses.value, answers);
      if (target !== undefined) go(`${target}${here.pathname}${here.search}${here.hash}`);
    })().finally(() => {
      running = undefined;
    });
    return running;
  };

  // Only admins may read the settings. For anyone else, this page stays where it is.
  const load = async () => {
    await loadSession();
    if (session.value && isAdmin.value) rememberAddresses((await api.settings.get()).addresses);
  };
  void load()
    .catch(() => undefined)
    .then(check);

  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  const onOnline = () => void check();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  const stopWatch = watch(livePaused, (paused) => {
    if (paused) void check();
  });
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    stopWatch();
  };
};
