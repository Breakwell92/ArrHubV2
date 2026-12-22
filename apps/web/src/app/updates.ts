import type { Router } from 'vue-router';
import { useMusicPlayer } from '@/features/music/player-store';

const reloadedAtKey = 'arrhub.reloaded-at';

/**
 * Moves the app to a new version by itself. The service worker asks the server for the page first,
 * so opening or reloading ArrHub always gives the latest. This covers an app that stays open for
 * days, as it does on a phone: the next change of screen loads the new version.
 */
export const startUpdates = (router: Router) => {
  // A screen's file is gone from the server once a new version replaces it.
  window.addEventListener('vite:preloadError', (event) => {
    const reloadedAt = Number(sessionStorage.getItem(reloadedAtKey));
    // If that didn't help, the server can't be reached, and reloading again won't help either.
    if (Date.now() - reloadedAt < 10_000) return;
    event.preventDefault();
    sessionStorage.setItem(reloadedAtKey, String(Date.now()));
    window.location.reload();
  });

  // Browsers only have this over HTTPS and on localhost.
  if (!import.meta.env.PROD || import.meta.env.MODE === 'mock' || !('serviceWorker' in navigator)) {
    return;
  }

  let ready: ServiceWorker | undefined;
  router.beforeEach((to) => {
    // Loading the page again would stop the music, so that waits until it is paused.
    if (!ready || useMusicPlayer().playing) return true;
    const href = router.resolve(to).href;
    let gone = false;
    const go = () => {
      if (gone) return;
      gone = true;
      window.location.assign(href);
    };
    // Load the screen once the new version is in charge, or after a moment if it never says so.
    navigator.serviceWorker.addEventListener('controllerchange', go, { once: true });
    setTimeout(go, 3000);
    ready.postMessage('activate');
    return false;
  });

  const watchForUpdates = async () => {
    const registration = await navigator.serviceWorker.register('/sw.js');
    // This page was just loaded, so it is already the new version.
    registration.waiting?.postMessage('activate');
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        // Without a controller, this is the first install and not an update.
        if (worker.state === 'installed' && navigator.serviceWorker.controller) ready = worker;
      });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') registration.update().catch(() => undefined);
    });
  };
  // The app works without it, just not offline.
  watchForUpdates().catch((error: unknown) => {
    console.warn('The service worker did not start', error);
  });
};
