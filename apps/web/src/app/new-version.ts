import { computed, onScopeDispose, readonly, shallowRef } from 'vue';
import { useServerEvent } from '@/api/live-events';

/** The app's own files a page asks for. Vite names them after their contents. */
export const filesOf = (html: string): string[] =>
  [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(([, path = '']) => path).sort();

/** The files of the server's page now. None if it doesn't answer with one, as in `pnpm dev`. */
const askServer = async (): Promise<string[]> => {
  // Not a navigation, so the service worker leaves it to the server.
  const response = await fetch('/', {
    cache: 'no-store',
    headers: { accept: 'text/html' },
    signal: AbortSignal.timeout(10_000),
  });
  return response.ok ? filesOf(await response.text()) : [];
};

/**
 * Notices when the server has another version of the app than this page. It looks when live updates
 * start again after the server restarted, and when the app is opened again, as a phone may have
 * slept through the update. It compares the app itself, not the server's version, so it needs no
 * service worker and never asks for a refresh that would change nothing.
 */
export const useNewVersion = (loaded = filesOf(document.documentElement.outerHTML)) => {
  /** The files of the version waiting, as one text. */
  const waiting = shallowRef<string>();
  const dismissed = shallowRef<string>();

  let running = false;
  let again = false;
  const check = async () => {
    // The server may have restarted since the question under way was asked.
    again = running;
    if (running) return;
    running = true;
    try {
      const files = await askServer();
      if (files.length > 0) {
        const isNew = files.some((file) => !loaded.includes(file));
        waiting.value = isNew ? files.join() : undefined;
      }
    } catch {
      // The server is away. Live updates start again when it is back.
    } finally {
      running = false;
    }
    if (again) await check();
  };

  useServerEvent('resync', () => void check());
  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  document.addEventListener('visibilitychange', onVisible);
  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', onVisible);
  });

  return {
    /** Whether to offer a refresh. */
    offered: computed(() => waiting.value !== undefined && waiting.value !== dismissed.value),
    waiting: readonly(waiting),
    /** Not again until there is yet another version. */
    dismiss: () => {
      dismissed.value = waiting.value;
    },
  };
};
