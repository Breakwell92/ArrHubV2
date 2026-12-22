import type { RouteAccess, Session } from '@arrhub/contracts';
import { computed, shallowRef } from 'vue';
import { api } from '@/api';

const storageKey = 'arrhub.session';

const remembered = (): Session | undefined => {
  try {
    return (JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Session | null) ?? undefined;
  } catch {
    return undefined;
  }
};

/**
 * Who is signed in, as the server last said. It only decides what the app shows: the server checks
 * every request by itself. Remembered, so the app opens the same way without a connection. While it
 * isn't known at all, the app shows everything.
 */
export const session = shallowRef<Session | undefined>(remembered());

export const isAdmin = computed(() => (session.value?.role ?? 'admin') === 'admin');
/** Whether they may use something with this access. Without one, it is for admins. */
export const may = (access: RouteAccess | undefined): boolean =>
  access !== undefined || isAdmin.value;
export const canDownload = computed(() => session.value?.canDownload ?? true);

let asked = false;
let loading: Promise<void> | undefined;

export const setSession = (next: Session) => {
  asked = true;
  session.value = next;
  localStorage.setItem(storageKey, JSON.stringify(next));
};

/** Forgets who was signed in, so the next screen asks again. */
export const clearSession = () => {
  asked = false;
  loading = undefined;
  session.value = undefined;
  localStorage.removeItem(storageKey);
};

/**
 * Asks the server once, and waits for it only if this browser doesn't remember the last answer. A
 * 401 opens the sign-in screen by itself. After any failure, the next screen asks again.
 */
export const loadSession = async (): Promise<void> => {
  if (asked) return;
  if (!loading) {
    const current: Promise<void> = api.session
      .get({ signal: AbortSignal.timeout(5000) })
      .then((answer) => {
        if (loading === current) setSession(answer);
      })
      .catch(() => undefined)
      .finally(() => {
        if (loading === current) loading = undefined;
      });
    loading = current;
  }
  if (!session.value) await loading;
};
