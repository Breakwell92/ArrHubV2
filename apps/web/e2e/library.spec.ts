import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

/** Picks a filter: from its dropdown on a phone, from its pills on a desktop. */
const pickFilter = async (page: Page, filter: string, choice: string) => {
  if (isPhone()) {
    const dropdown = page.getByRole('combobox', { name: filter });
    await dropdown.click();
    await page.getByRole('option', { name: choice, exact: true }).click();
    await expect(dropdown).toHaveText(choice);
  } else {
    await page.getByRole('group', { name: filter }).getByText(choice, { exact: true }).click();
  }
};

const titles = (page: Page) => page.getByRole('list', { name: 'Titles' }).getByRole('listitem');

const noSideScroll = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBe(0);
};

test('browses the library by type and status, as posters or a list', async ({ page }) => {
  await page.goto('/library');
  await expect(titles(page).first()).toBeVisible();
  const all = await titles(page).count();

  await pickFilter(page, 'Media type', 'Anime');
  await expect(page).toHaveURL(/type=anime/);
  await expect.poll(() => titles(page).count()).toBeLessThan(all);
  for (const text of await titles(page).allTextContents()) expect(text).toContain('Anime');

  await pickFilter(page, 'Status', 'Downloaded');
  await expect(page).toHaveURL(/status=downloaded/);
  await expect(titles(page).first()).toContainText('Downloaded');

  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(titles(page).first().getByRole('link')).toBeVisible();
  await noSideScroll(page);

  // On a phone the pills are folded away, and on a desktop the dropdowns are.
  await expect(page.getByRole('group', { name: 'Status' })).toBeVisible({ visible: !isPhone() });
  await expect(page.getByRole('combobox', { name: 'Status' })).toBeVisible({ visible: isPhone() });

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('nothing like this');
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => titles(page).count()).toBe(all);
});

test('opens a series, changes its monitoring, and goes back to the same filters', async ({
  page,
}) => {
  await page.goto('/library?type=series');
  await page.getByRole('link', { name: /Severance/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Severance');
  await expect(page).toHaveTitle('Severance · ArrHub');

  const episode = page.getByRole('switch', { name: 'Monitor S02E04' });
  await expect(episode).toBeChecked();
  await episode.click();
  await expect(episode).not.toBeChecked();

  await expect(page.getByRole('link', { name: 'Search Season 2' })).toHaveAttribute(
    'href',
    /\/search\?titleId=.+&seasonId=/,
  );
  await expect(page.getByRole('link', { name: 'Play S02E01' })).toHaveAttribute(
    'href',
    /^\/play\//,
  );
  await expect(page.getByRole('link', { name: 'Download Season 2' })).toHaveAttribute(
    'href',
    /^\/download\/seasons\/.+\?name=Severance/,
  );
  await noSideScroll(page);

  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page).toHaveURL(/\/library\?type=series$/);
});

test('adds a title and opens it', async ({ page }) => {
  await page.goto('/library');
  await page.getByRole('link', { name: 'Add title' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a title');

  await page.getByRole('searchbox').fill('bear');
  await page.getByRole('button', { name: 'Add The Bear' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Folder')).toHaveValue('/media/series');
  await expect(sheet.getByRole('switch', { name: 'Search now' })).toBeChecked();
  await noSideScroll(page);
  await sheet.getByRole('button', { name: 'Add to library' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Bear');
  await expect(page).toHaveURL(/\/library\/[\w-]+$/);
  // A reload would start the mock again, so this stays in the app.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: /^Library/ })
    .click();
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('bear');
  await expect(titles(page)).toHaveCount(1);
});
