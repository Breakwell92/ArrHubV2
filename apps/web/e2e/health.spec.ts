import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

const openHealth = async (page: Page) => {
  await page.goto('/library');
  const link = page.getByRole('link', { name: 'Health' });
  if (isPhone()) await page.getByRole('button', { name: 'More' }).click();
  await link.click();
  await expect(page).toHaveURL('/health');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Health');
};

test('shows indexers, disks and cleanup, and tries a failing indexer again', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await openHealth(page);

  await expect(page.getByTestId('indexer-summary')).toHaveText(
    '4 of 6 healthy, 1 failing, since ArrHub started.',
  );
  const rutor = page.locator('[data-indexer="RuTor"]');
  await expect(rutor.getByTestId('state')).toHaveText('Failing');
  await expect(rutor.getByTestId('last-error')).toContainText('FlareSolverr did not answer');
  await expect(page.locator('[data-indexer="YTS"]').getByTestId('state')).toHaveText('Off');

  await expect(page.locator('[data-disk]')).toHaveCount(2);
  await expect(page.getByTestId('threshold')).toContainText('less than 20 GB free');
  await expect(page.locator('[data-suggestion]')).toHaveCount(2);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);

  await rutor.getByRole('button', { name: 'Try again: RuTor' }).click();
  await expect(rutor.getByTestId('check-result')).toContainText('It did not work');
  expect(problems).toEqual([]);
});

test('changes the disk space warning', async ({ page }) => {
  await openHealth(page);
  const downloads = page.locator('[data-disk="/downloads"]');
  await expect(downloads).not.toContainText('Less than');

  const threshold = page.getByTestId('threshold');
  await threshold.getByRole('button', { name: 'Change warning' }).click();
  const input = threshold.getByLabel('Warn below, in GB free');
  await expect(input).toBeFocused();
  await input.fill('100');
  await threshold.getByRole('button', { name: 'Save warning' }).click();

  await expect(downloads).toContainText('Less than 100 GB free');
  await expect(page.locator('[data-disk="/media"]')).not.toContainText('Less than');
  await expect(threshold).toContainText('less than 100 GB free');
});

test('removes cleanup suggestions only after a confirm', async ({ page }) => {
  await openHealth(page);
  await expect(page.getByTestId('cleanup-summary')).toContainText('27.0 GB could be freed');

  const torrent = page.locator('[data-suggestion="seeded_torrent"]');
  await torrent.getByRole('button', { name: /^Remove/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('The files already in the library stay.');
  await dialog.getByRole('button', { name: 'Remove torrent' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(torrent).toHaveCount(0);
  await expect(page.getByTestId('announcement')).toContainText('Removed the torrent');

  const file = page.locator('[data-suggestion="superseded_file"]');
  await file.getByRole('button', { name: /^Delete/ }).click();
  await expect(dialog).toContainText('The delete is permanent');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(file).toHaveCount(1);

  await file.getByRole('button', { name: /^Delete/ }).click();
  await dialog.getByRole('button', { name: 'Delete for good' }).click();
  await expect(file).toHaveCount(0);
  await expect(page.getByText('Nothing to clean up.')).toBeVisible();
});
