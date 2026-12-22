// Opens ArrHub's own screens without a connection. It answers only for the page and the files
// listed here, so API calls, the event stream and media always go straight to the server.
// It also shows notifications. pwa/plugin.ts fills in the two placeholders and writes the result to dist/sw.js.

const cachePrefix = 'arrhub-shell-';
const cacheName = cachePrefix + '__VERSION__';
const files = __FILES__;

self.addEventListener('install', (event) => {
  const requests = ['/', ...files].map((path) => new Request(path, { cache: 'reload' }));
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(requests)));
});

// An open page still needs the old version's files, so it says when to switch.
self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const removeOld = async () => {
    const names = await caches.keys();
    const old = names.filter((name) => name.startsWith(cachePrefix) && name !== cacheName);
    await Promise.all(old.map((name) => caches.delete(name)));
  };
  event.waitUntil(removeOld());
});

const fromCache = async (path) => (await caches.open(cacheName)).match(path);

/** The server's page if it answers soon, so an old version never sticks. */
const openPage = async (request) => {
  try {
    return await fetch(request, { signal: AbortSignal.timeout(4000) });
  } catch {
    return (await fromCache('/')) ?? Response.error();
  }
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  if (pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') event.respondWith(openPage(request));
  else if (files.includes(pathname)) {
    event.respondWith(fromCache(pathname).then((cached) => cached ?? fetch(request)));
  }
});

// A PushMessage from the contract. A browser wants every push shown, so an unreadable one is too.
const readMessage = (data) => {
  try {
    return data.json();
  } catch {
    return { title: 'ArrHub', body: 'Something happened in ArrHub', tag: 'unknown', path: '/' };
  }
};

self.addEventListener('push', (event) => {
  const { title, body, tag, path } = readMessage(event.data);
  const show = self.registration.showNotification(title, {
    body,
    tag,
    // One that replaces another still makes a sound.
    renotify: true,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { path },
  });
  event.waitUntil(show);
});

/** Opens the notification's screen, in ArrHub's own window when there is one. */
const openScreen = async (path) => {
  const [client] = await self.clients.matchAll({ type: 'window' });
  if (!client) return self.clients.openWindow(path);
  await client.focus();
  return client.navigate(path);
};

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openScreen(event.notification.data?.path ?? '/'));
});
