import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';
const download = (page: Page, name: string) =>
  page.locator('[data-download]').filter({ hasText: name });

const openQueue = async (page: Page) => {
  await page.goto('/queue');
  await expect(page.locator('[data-download]')).toHaveCount(5);
};

const openRow = async (page: Page, name: string) => {
  const button = download(page, name).locator('button[aria-expanded]');
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const drawer = page.locator(`#${(await button.getAttribute('aria-controls')) ?? ''}`);
  await expect(drawer).toBeVisible();
  return drawer;
};

test('follows downloads live in compact rows, through the language check', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await openQueue(page);
  // The same rows on a phone and a desktop.
  await expect(page.getByRole('table')).toHaveCount(0);

  const frieren = download(page, 'Frieren');
  const header = frieren.locator('button[aria-expanded]');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(frieren.getByTestId('episode')).toHaveText('Episode 6');
  await expect(frieren.getByTestId('speed')).toContainText('/s');
  await expect(frieren.getByTestId('eta')).toContainText('left');
  await expect(frieren.getByTestId('release')).toBeHidden();

  const drawer = await openRow(page, 'Frieren');
  await expect(drawer).toContainText('[FakeSubs] Frieren - 06');
  await expect(drawer.getByRole('link', { name: 'Open in library' })).toHaveAttribute(
    'href',
    /^\/library\//,
  );
  // The drawer sits right under its row.
  const headerBox = await header.boundingBox();
  const drawerBox = await drawer.boundingBox();
  expect(
    Math.abs((drawerBox?.y ?? 0) - ((headerBox?.y ?? 0) + (headerBox?.height ?? 0))),
  ).toBeLessThan(2);

  // The mock moves each download on every second, and pushes the change. The drawer stays open.
  const percent = drawer.getByTestId('percent');
  const first = await percent.textContent();
  await expect(percent).not.toHaveText(first ?? '', { timeout: 5_000 });
  await expect(header).toHaveAttribute('aria-expanded', 'true');

  // Its name promised English, but the file has only Japanese audio.
  await expect(frieren.getByTestId('status')).toHaveText('Rejected by the language check', {
    timeout: 20_000,
  });
  await expect(drawer).toContainText('Audio ja');
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await expect(download(page, 'Dandadan').getByTestId('status')).toHaveText('Stalled');
  await expect(download(page, 'Flow').getByTestId('status')).toHaveText('Queued');

  // One drawer at a time.
  await openRow(page, 'Dandadan');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(drawer).toBeHidden();
  // Waiting for a download slot in qBittorrent.
  await expect((await openRow(page, 'Flow')).getByTestId('state')).toHaveText('Queued');
  expect(problems).toEqual([]);
});

test('shows a small language badge once a download is checked, and why in its drawer', async ({
  page,
}) => {
  await openQueue(page);
  const frieren = download(page, 'Frieren');
  await expect(frieren.getByTestId('language-badge')).toHaveCount(0);
  // The check after the download finds Japanese audio with English subtitles.
  const badge = frieren.getByTestId('language-badge');
  await expect(badge).toHaveAttribute('data-kind', 'subtitles', { timeout: 20_000 });
  await expect(badge).toHaveAttribute('data-match', 'no_match');
  await expect(badge).toContainText('Subs only 99%');
  // Small enough to keep the row compact.
  expect((await badge.boundingBox())?.height).toBeLessThanOrEqual(24);

  const drawer = await openRow(page, 'Frieren');
  await expect(drawer.getByTestId('pick-reason')).toContainText('Picked by you');
  const why = drawer.getByTestId('language-why');
  await expect(why.locator('[data-stage]')).toHaveCount(5);
  await expect(why.locator('[data-decided]')).toHaveAttribute(
    'data-stage',
    'downloaded_file_check',
  );
  await expect(why.locator('[data-decided]')).toContainText('Post-download check');
  await expect(why.locator('[data-stage="ai_judge"]')).toContainText('Most likely Japanese');
});

test('removes and blocklists after asking, and history says so', async ({ page }) => {
  await openQueue(page);
  const dandadan = download(page, 'Dandadan');
  const choose = async () => {
    const drawer = await openRow(page, 'Dandadan');
    await drawer.getByRole('button', { name: 'Remove and blocklist…' }).click();
  };
  await choose();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('never grabbed again');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(dandadan).toHaveCount(1);

  await choose();
  await dialog.getByRole('button', { name: 'Remove and blocklist' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(dandadan).toHaveCount(0);
  await expect(page.getByTestId('announcement')).toHaveText('Removed and blocklisted Dandadan');

  await page.getByRole('link', { name: 'History' }).first().click();
  await expect(page).toHaveURL(/\/queue\/history$/);
  await page.getByRole('group', { name: 'Show' }).getByText('Blocklisted').click();
  await expect(page).toHaveURL(/type=blocklisted/);
  const entries = page.locator('[data-history]');
  await expect(entries.first()).toContainText('Dandadan');
  await expect(entries.filter({ hasNotText: 'Blocklisted' })).toHaveCount(0);
});

test('retries a failed import from its drawer, and says it worked', async ({ page }) => {
  await openQueue(page);
  const andor = download(page, 'Andor');
  await expect(andor.getByTestId('status')).toHaveText('Import failed');
  const drawer = await openRow(page, 'Andor');
  await expect(drawer.getByTestId('error')).toContainText('add a path mapping');
  // Only a failed import offers it.
  await expect(
    (await openRow(page, 'Dandadan')).getByRole('button', { name: 'Retry import' }),
  ).toHaveCount(0);

  await openRow(page, 'Andor');
  const retry = drawer.getByRole('button', { name: 'Retry import' });
  await expect(retry).toBeVisible();
  if (isPhone()) {
    const box = await retry.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await retry.click();
  await expect(drawer.getByTestId('retry-result')).toHaveText('Imported.');
  await expect(andor.getByTestId('status')).toHaveText('Imported');
  await expect(drawer.getByTestId('import')).toHaveText('Imported');
  await expect(drawer.getByTestId('error')).toHaveCount(0);
  await expect(retry).toHaveCount(0);

  await page.getByRole('link', { name: 'History' }).first().click();
  await page.getByRole('group', { name: 'Show' }).getByText('Imported').click();
  await expect(page.locator('[data-history]').first()).toContainText('Andor');
});

test('history filters by what happened, and shows no text behind it', async ({ page }) => {
  await page.goto('/queue/history?type=failed');
  const entries = page.locator('[data-history]');
  await expect(entries).toHaveCount(3);
  await expect(entries.filter({ hasText: 'Flow' })).toContainText('Download failed');
  await expect(entries.filter({ hasText: 'No progress for 6 hours' })).toHaveCount(0);
  await expect(
    entries.filter({ hasText: 'Andor' }).getByRole('link', { name: /Search/ }),
  ).toHaveAttribute('href', /^\/search\?titleId=/);
  await page.getByRole('group', { name: 'Show' }).getByText('All').click();
  await expect(entries).toHaveCount(7);
});

test('fits the screen, with controls big enough to touch', async ({ page }) => {
  for (const path of ['/queue', '/queue/history']) {
    await page.goto(path);
    await expect(page.locator('[data-download], [data-history]').first()).toBeVisible();
    if (path === '/queue') await openRow(page, 'Severance');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBe(0);
    if (!isPhone()) continue;
    for (const control of await page.locator('main a:visible, main button:visible').all()) {
      const box = await control.boundingBox();
      const name = (await control.getAttribute('aria-label')) ?? (await control.textContent());
      expect(box?.height, `${path} ${name ?? ''}`).toBeGreaterThanOrEqual(44);
      expect(box?.width, `${path} ${name ?? ''}`).toBeGreaterThanOrEqual(44);
    }
  }
});
