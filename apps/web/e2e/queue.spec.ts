import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';
const download = (page: Page, name: string) =>
  page.locator('[data-download]').filter({ hasText: name });

const openQueue = async (page: Page) => {
  await page.goto('/queue');
  await expect(page.locator('[data-download]')).toHaveCount(3);
};

test('follows downloads live, through the language check', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await openQueue(page);
  // Cards on a phone, a table on a desktop.
  await expect(page.getByRole('table')).toHaveCount(isPhone() ? 0 : 1);

  const frieren = download(page, 'Frieren');
  const percent = frieren.getByTestId('percent');
  const first = await percent.textContent();
  // The mock moves each download on every second, and pushes the change.
  await expect(percent).not.toHaveText(first ?? '', { timeout: 5_000 });
  await expect(frieren.getByTestId('speed')).toContainText('/s');
  await expect(frieren.getByRole('link').first()).toHaveAttribute('href', /^\/library\//);

  // Its name promised English, but the file has only Japanese audio.
  await expect(frieren.getByTestId('status')).toHaveText('Rejected by the language check', {
    timeout: 20_000,
  });
  await expect(frieren).toContainText('Audio ja');
  await expect(download(page, 'Dandadan').getByTestId('status')).toHaveText('Stalled');
  expect(problems).toEqual([]);
});

test('removes and blocklists after asking, and history says so', async ({ page }) => {
  await openQueue(page);
  const dandadan = download(page, 'Dandadan');
  const menu = async () => {
    await dandadan.getByRole('button', { name: /^Actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Remove and blocklist…' }).click();
  };
  await menu();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('never grabbed again');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(dandadan).toHaveCount(1);

  await menu();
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
  await expect(entries.first()).toContainText('[Judas] Dandadan');
  for (const entry of await entries.all()) await expect(entry).toContainText('Blocklisted');
});

test('history filters by what happened, with the reason for each', async ({ page }) => {
  await page.goto('/queue/history?type=failed');
  const entries = page.locator('[data-history]');
  await expect(entries).toHaveCount(3);
  await expect(entries.filter({ hasText: 'Flow' })).toContainText('No progress for 6 hours');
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
