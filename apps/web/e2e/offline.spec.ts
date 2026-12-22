import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// The second test changes the worker that the first one uses.
test.describe.configure({ mode: 'default' });

const workerFile = join(import.meta.dirname, '../node_modules/.e2e/sw.js');

test.beforeEach(async ({ context }) => {
  await context.route('**/api/**', (route) => route.fulfill({ json: { items: [], total: 7 } }));
});

const cachedPaths = () =>
  caches
    .keys()
    .then((names) =>
      Promise.all(
        names.map(async (name) => {
          const requests = await (await caches.open(name)).keys();
          return requests.map((request) => new URL(request.url).pathname);
        }),
      ),
    )
    .then((paths) => paths.flat());

test('opens without a connection, and never stores API answers', async ({ page, context }) => {
  await page.goto('/films');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The first visit installs the worker, and the second goes through it.
  await page.reload();
  await expect(page.getByRole('link', { name: /Needs attention/ })).toHaveText(/7$/);

  const paths = await page.evaluate(cachedPaths);
  expect(paths).toContain('/');
  expect(paths.filter((path) => path.startsWith('/api'))).toEqual([]);

  await context.unroute('**/api/**');
  await context.setOffline(true);
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Calendar');
  await expect(page.getByText('Live updates paused')).toBeVisible({ timeout: 10_000 });
});

test('shows a notification from the server', async ({ page, context }) => {
  const devtools = await context.newCDPSession(page);
  const registered = new Promise<string>((resolve) => {
    devtools.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const [first] = registrations;
      if (first) resolve(first.registrationId);
    });
  });
  await devtools.send('ServiceWorker.enable');
  await page.goto('/films');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Playwright's headless shell always refuses notifications, so note what would be shown.
  const [worker] = context.serviceWorkers();
  if (!worker) throw new Error('no service worker');
  await worker.evaluate(() => {
    const scope = globalThis as unknown as {
      registration: ServiceWorkerRegistration;
      shown: unknown[];
    };
    scope.shown = [];
    scope.registration.showNotification = (title, options) => {
      scope.shown.push({ title, ...options });
      return Promise.resolve();
    };
  });
  const message = { title: 'Alien', body: 'Ready to watch', tag: 'title:1' };
  const path = '/queue';
  await devtools.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(page.url()).origin,
    registrationId: await registered,
    data: JSON.stringify({ ...message, path }),
  });
  const shown = () => worker.evaluate(() => (globalThis as unknown as { shown: unknown[] }).shown);
  await expect.poll(shown).toEqual([expect.objectContaining({ ...message, data: { path } })]);
});

let restoreWorker: (() => Promise<void>) | undefined;
test.afterEach(async () => {
  await restoreWorker?.();
  restoreWorker = undefined;
});

test('moves to a new version at the next change of screen', async ({ page }) => {
  await page.goto('/films');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  const oldCaches = await page.evaluate(() => caches.keys());
  expect(oldCaches).toHaveLength(1);

  // A new build: the same worker with another version. Put back afterwards, so a retry starts clean.
  const script = await readFile(workerFile, 'utf8');
  restoreWorker = () => writeFile(workerFile, script);
  await writeFile(workerFile, script.replace(/(const cacheName = .*)';/, "$1new';"));
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        return registration?.waiting?.state;
      }),
    )
    .toBe('installed');
  expect(await page.evaluate(() => caches.keys())).toHaveLength(2);

  await page.evaluate(() => Object.assign(window, { oldPage: true }));
  await page.getByRole('link', { name: 'Queue' }).click();
  await expect(page).toHaveURL('/queue');
  await expect.poll(() => page.evaluate(() => 'oldPage' in window)).toBe(false);
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`${oldCaches[0] ?? ''}new`]);
});
