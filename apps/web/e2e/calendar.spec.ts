import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

/** Today in the browser's time zone, as the screen reckons it. */
const browserToday = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  });

test('shows recent and coming episodes and releases, each opening its title', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto('/calendar?view=agenda');
  const today = page.locator('[data-today]');
  await expect(today.getByRole('heading')).toContainText('Today');

  // The mock has films, series and anime, some out without a file and some still to come.
  const entries = page.locator('[data-entry]');
  await expect(entries.filter({ hasText: 'A Film Out Next Week' })).toContainText('Release');
  await expect(entries.filter({ hasText: 'Dandadan' }).first()).toBeVisible();
  await expect(page.locator('[data-entry="missing"]').first()).toBeVisible();
  await expect(page.locator('[data-entry="upcoming"]').first()).toBeVisible();
  // Recent days sit above today, and it opens at today.
  const before = await page
    .locator('[data-day]')
    .evaluateAll(
      (days, now) => days.filter((day) => (day.getAttribute('data-day') ?? '') < now).length,
      await browserToday(page),
    );
  expect(before).toBeGreaterThan(0);
  await expect(today).toBeInViewport();

  const severance = entries.filter({ hasText: 'Severance' }).first();
  await expect(severance).toHaveAttribute('aria-label', /^Severance, S02E\d\d/);
  await severance.click();
  await expect(page).toHaveURL(/\/library\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Severance');
  expect(problems).toEqual([]);
});

test('reaches further back and on', async ({ page }) => {
  await page.goto('/calendar?view=agenda');
  const days = page.locator('[data-day]');
  await expect(days.first()).toBeVisible();
  const first = await days.first().getAttribute('data-day');
  await page.getByRole('button', { name: 'Show earlier' }).click();
  await expect(days.first()).not.toHaveAttribute('data-day', first ?? '');
  // The mock has nothing past next week, so look at what it asks for.
  const until = (url: string) => new URL(url).searchParams.get('to') ?? '';
  const asked = page.waitForRequest((request) => request.url().includes('/api/calendar?'));
  await page.getByRole('button', { name: 'Show later' }).click();
  const later = until((await asked).url());
  expect(later > (await browserToday(page))).toBe(true);
  const again = page.waitForRequest((request) => request.url().includes('/api/calendar?'));
  await page.getByRole('button', { name: 'Show later' }).click();
  expect(until((await again).url()) > later).toBe(true);
});

test('has a week and a month on a wider screen', async ({ page }) => {
  test.skip(isPhone(), 'A phone has only the agenda');
  await page.goto('/calendar');
  const view = page.getByRole('group', { name: 'View' });
  await expect(view.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
  const week = page.getByRole('list', { name: 'Week' });
  await expect(week.locator(':scope > li')).toHaveCount(7);
  await expect(week.locator('[aria-current="date"]')).toHaveAttribute(
    'data-day',
    await browserToday(page),
  );

  const period = page.getByTestId('period');
  const thisWeek = await period.textContent();
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(period).not.toHaveText(thisWeek ?? '');
  await expect(page).toHaveURL(/date=\d{4}-\d{2}-\d{2}/);
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(period).toHaveText(thisWeek ?? '');

  await view.getByRole('button', { name: 'Month' }).click();
  await expect(page).toHaveURL(/view=month/);
  const month = page.getByRole('table', { name: 'Month' });
  await expect(month.locator('[aria-current="date"]')).toHaveCount(1);
  await expect(month.locator('[data-entry]').first()).toBeVisible();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page).toHaveURL(/date=\d{4}-\d{2}-01/);
  // Two months back, as last month's grid can end with the first days of this one.
  const lastMonth = page.url();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page).not.toHaveURL(lastMonth);
  await expect(month.locator('[aria-current="date"]')).toHaveCount(0);
});

test('fits the screen, with controls big enough to touch', async ({ page }) => {
  await page.goto('/calendar');
  await expect(page.locator('[data-day]').first()).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  if (!isPhone()) return;
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);
  for (const control of await page.locator('main a:visible, main button:visible').all()) {
    const box = await control.boundingBox();
    const name = (await control.getAttribute('aria-label')) ?? (await control.textContent());
    expect(box?.height, name ?? '').toBeGreaterThanOrEqual(44);
    expect(box?.width, name ?? '').toBeGreaterThanOrEqual(44);
  }
});
