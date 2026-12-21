import { expect, type Page, test } from '@playwright/test';

const titles = (page: Page) => page.getByRole('list', { name: 'Titles' }).getByRole('listitem');

const openRemoveDialog = async (page: Page, name: string) => {
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Remove from library' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(`Remove ${name}?`);
  return dialog;
};

test('removes a title and keeps its files, back to the same filters', async ({ page }) => {
  await page.goto('/library?type=series');
  await expect(titles(page).first()).toBeVisible();
  const before = await titles(page).count();

  const dialog = await openRemoveDialog(page, 'Severance');
  const deleteFiles = dialog.getByRole('checkbox', { name: /Also delete its files from disk/ });
  await expect(deleteFiles).not.toBeChecked();
  await expect(dialog).toContainText(/\d+ files?, [\d.]+ [KMGT]?B/);
  await dialog.getByRole('button', { name: 'Remove from library' }).click();

  await expect(page).toHaveURL(/\/library\?type=series$/);
  await expect(page.getByTestId('announcement')).toHaveText('Removed Severance from the library');
  await expect.poll(() => titles(page).count()).toBe(before - 1);
  await expect(page.getByRole('link', { name: /Severance/ })).toHaveCount(0);
});

test('deletes the files too only after saying it cannot be undone', async ({ page }) => {
  await page.goto('/library?type=series');
  const dialog = await openRemoveDialog(page, 'Severance');

  await expect(dialog).not.toContainText("can't be undone");
  await dialog.getByRole('checkbox', { name: /Also delete its files from disk/ }).check();
  await expect(dialog).toContainText("can't be undone");
  await expect(dialog.getByRole('button', { name: 'Remove from library' })).toHaveCount(0);

  const request = page.waitForRequest(
    (candidate) => candidate.method() === 'DELETE' && candidate.url().includes('/api/library/'),
  );
  await dialog.getByRole('button', { name: 'Remove and delete files' }).click();
  expect(new URL((await request).url()).searchParams.get('deleteFiles')).toBe('true');

  await expect(page.getByTestId('announcement')).toHaveText(
    'Removed Severance and deleted its files',
  );
  await expect(page.getByRole('link', { name: /Severance/ })).toHaveCount(0);
});

test('cancelling keeps the title', async ({ page }) => {
  await page.goto('/library?type=series');
  const dialog = await openRemoveDialog(page, 'Severance');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Severance');
});
