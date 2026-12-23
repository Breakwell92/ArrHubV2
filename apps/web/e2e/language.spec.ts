import { expect, test } from '@playwright/test';

test("sets a title's language preference, and re-checks its files when asked", async ({ page }) => {
  await page.goto('/tv');
  await page.getByRole('link', { name: /Frieren/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Frieren');

  await page
    .getByRole('main')
    .getByRole('button', { name: /^Settings/ })
    .click();
  const language = page.getByRole('group', { name: 'Language' });
  await expect(language.getByRole('radio', { name: /English required/ })).toBeChecked();
  await expect(language.getByRole('radio', { name: /^Default/ })).toBeVisible();
  await expect(language).toContainText('Follow the default: English preferred.');

  await language.getByText('Original preferred').click();
  await expect(language.getByRole('radio', { name: /Original preferred/ })).toBeChecked();
  await expect(page.getByText('Saved: Original preferred.')).toBeVisible();

  const offer = page.getByTestId('recheck-offer');
  await expect(offer).toContainText('Check the files again?');
  await offer.getByRole('button', { name: 'Re-check files' }).click();
  await expect(offer).toBeHidden();
  await expect(page.getByText('Re-checking in the background')).toBeVisible();

  // Back to the default. The offer comes again, and can be turned down.
  await language.getByText('Follow the default').click();
  await expect(page.getByText('Saved: the default.')).toBeVisible();
  await offer.getByRole('button', { name: 'Not now' }).click();
  await expect(offer).toBeHidden();
});

test('offers no re-check for a title with nothing downloaded', async ({ page }) => {
  await page.goto('/films');
  await page.getByRole('link', { name: /A Film Out Next Week/ }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Settings/ })
    .click();
  const language = page.getByRole('group', { name: 'Language' });
  await expect(language.getByRole('radio', { name: /^Default/ })).toBeChecked();
  await language.getByText('English required').click();
  await expect(page.getByText('Saved: English required.')).toBeVisible();
  await expect(page.getByTestId('recheck-offer')).toBeHidden();
});

test('changes the defaults and the confidence threshold, and shows reputation', async ({
  page,
}) => {
  await page.goto('/settings/language');
  await expect(page.getByRole('heading', { level: 2, name: 'Language' })).toBeVisible();

  const library = page.getByRole('group', { name: 'Library default' });
  const anime = page.getByRole('group', { name: 'Anime default' });
  await expect(library.getByRole('radio', { name: /Any language/ })).toBeChecked();
  await expect(anime.getByRole('radio', { name: /English preferred/ })).toBeChecked();

  await library.getByText('Original preferred').click();
  await expect(page.getByText('Saved: Original preferred for the library.')).toBeVisible();
  await anime.getByText('English required').click();
  await expect(page.getByText('Saved: English required for anime.')).toBeVisible();

  const threshold = page.getByRole('slider', { name: 'Confidence threshold' });
  await expect(threshold).toHaveValue('80');
  await threshold.focus();
  await threshold.press('ArrowRight');
  await expect(page.getByTestId('threshold-value')).toHaveText('81%');
  await expect(page.getByText('Saved: 81% confidence.')).toBeVisible();

  // What was saved is what the server gives back. The mock forgets on a reload, so go and return.
  const list = page.getByRole('navigation', { name: 'Settings' });
  if (test.info().project.name === 'phone')
    await page.getByRole('link', { name: 'All settings' }).click();
  else await list.getByRole('link', { name: 'System status' }).click();
  await list.getByRole('link', { name: 'Language' }).click();
  await expect(library.getByRole('radio', { name: /Original preferred/ })).toBeChecked();
  await expect(anime.getByRole('radio', { name: /English required/ })).toBeChecked();
  await expect(threshold).toHaveValue('81');

  const reputation = page.getByRole('region', { name: 'Release groups' });
  await expect(reputation.getByRole('listitem').first()).toContainText('Yameii');
  await expect(page.getByRole('region', { name: 'Indexers' })).toContainText('Nyaa');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
