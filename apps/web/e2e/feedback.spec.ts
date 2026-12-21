import { expect, test } from '@playwright/test';

test('sets up Linear, then sends a bug from the screen it happened on', async ({ page }) => {
  await page.goto('/settings/feedback');
  await page.getByLabel('Linear API key').fill('lin_api_mock');
  await page.getByRole('button', { name: 'Test' }).click();
  await expect(page.getByTestId('check-result')).toContainText('Linear has 2 projects.');
  await page.getByLabel('Project').selectOption('ArrHub V2');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved. It is never shown again.')).toBeVisible();

  const open = async (name: string) => {
    const link = page.getByRole('link', { name, exact: true });
    const more = page.getByRole('button', { name: 'More' });
    if (test.info().project.name === 'phone' && name === 'Feedback') await more.click();
    await link.click();
  };
  await open('Queue');
  await expect(page).toHaveURL('/queue');
  await open('Feedback');
  await expect(page.getByText('the page you came from (/queue)')).toBeVisible();

  await page.getByLabel('Title').fill('The queue is stuck');
  await page.getByLabel('Details').fill('It stays at 99% after a restart.');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('link', { name: 'MOCK-1' })).toBeVisible();
});
