import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

/** Frieren in the mock, which has a shortlist, rejected releases and a failing indexer. */
const openFrieren = async (page: Page) => {
  await page.goto('/search');
  await page.getByRole('link', { name: /Frieren/ }).click();
  await expect(page).toHaveURL(/titleId=/);
  const titleId = new URL(page.url()).searchParams.get('titleId') ?? '';
  await expect(page.getByRole('heading', { level: 2, name: /Frieren/ })).toBeVisible();
  // The mock answers one indexer a second.
  await expect(page.getByText(/indexers have answered/)).toHaveCount(0, { timeout: 15_000 });
  return titleId;
};

test('shows the shortlist, the failed indexer and the rejected releases', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const titleId = await openFrieren(page);
  await expect(page.getByRole('link', { name: /Back to Frieren/ })).toHaveAttribute(
    'href',
    `/library/${titleId}`,
  );
  await expect(page.getByRole('alert').filter({ hasText: 'An indexer failed' })).toContainText(
    'RuTor',
  );
  const shortlist = page.getByRole('region', { name: 'Shortlist' });
  await expect(shortlist.locator('[data-release]')).toHaveCount(3);
  await expect(shortlist.locator('[data-release]').first()).toContainText("V2's pick");
  // Cards on a phone, a table on a desktop.
  await expect(shortlist.getByRole('table')).toHaveCount(isPhone() ? 0 : 1);

  const rejected = page.getByRole('region', { name: 'Rejected' });
  await expect(rejected.locator('[data-release]')).toHaveCount(0);
  await rejected.getByRole('button', { name: /^Too big/ }).click();
  await expect(rejected.locator('[data-release]')).toHaveCount(1);
  await expect(rejected).toContainText('over 20 GB limit');
  expect(problems).toEqual([]);
});

test('grabs a release that is not the pick, after asking', async ({ page }) => {
  await openFrieren(page);
  await page.getByRole('button', { name: /^Grab \[Yameii\]/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText("This isn't V2's pick");
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: /^Grab \[Yameii\]/ }).click();
  await dialog.getByRole('button', { name: 'Grab', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Sent to the download client')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Grab \[Yameii\]/ })).toBeDisabled();
});

test('fits the screen, with controls big enough to touch', async ({ page }) => {
  await openFrieren(page);
  await page.getByRole('button', { name: /^Too big/ }).click();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  if (!isPhone()) return;
  for (const control of await page.locator('main a:visible, main button:visible').all()) {
    const box = await control.boundingBox();
    const name = (await control.textContent()) ?? '';
    expect(box?.height, name).toBeGreaterThanOrEqual(44);
    expect(box?.width, name).toBeGreaterThanOrEqual(44);
  }
});

test('lists titles to search for without one in the address', async ({ page }) => {
  await page.goto('/search');
  await page.getByRole('link', { name: /Dandadan/ }).click();
  await expect(page).toHaveURL(/\/search\?titleId=/);
  await expect(page.getByRole('heading', { level: 2, name: 'Dandadan' })).toBeVisible();
});
