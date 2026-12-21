import { expect, test } from '@playwright/test';

// The mock's people and their photos are made up.

test('opens a title, one of its cast, one of their titles, and adds it', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto('/discover');
  await page
    .getByRole('list', { name: 'Trending' })
    .locator('[data-card]')
    .filter({ hasText: 'Arrival' })
    .getByRole('link')
    .click();
  await expect(page).toHaveURL(/\/discover\/title\/tmdb\/film\/329865$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Arrival');
  await expect(page.getByRole('list', { name: 'Genres' })).toContainText('Drama');
  await expect(
    page.getByRole('list', { name: 'More like this' }).locator('[data-card]'),
  ).not.toHaveCount(0);

  // A cast member, with a photo, opens their page.
  const cast = page.getByRole('list', { name: 'Cast' });
  const member = cast.locator('[data-person]').first();
  await expect(member.locator('img')).toHaveAttribute('src', /\/api\/images\/person-\d+$/);
  const name = (await member.locator('.font-medium').textContent())?.trim() ?? '';
  await member.getByRole('link').click();
  await expect(page).toHaveURL(/\/discover\/person\/tmdb\/\d+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(page.getByRole('list', { name: 'Known for' })).toBeVisible();

  // One of their titles that isn't in the library yet opens its own view, and is added.
  const next = page.locator('[data-card="new"]').filter({ hasNotText: 'Arrival' }).first();
  const label = await next.getByRole('button', { name: /^Add / }).getAttribute('aria-label');
  const title = label?.replace(/^Add /, '') ?? '';
  await next.getByRole('link').click();
  await expect(page).toHaveURL(/\/discover\/title\/tmdb\/(film|series)\/\d+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await page.getByRole('button', { name: `Add ${title}` }).click();
  await expect(page.getByRole('link', { name: 'Open in library' })).toBeVisible();

  // Back walks back through the views.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Arrival');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  expect(problems).toEqual([]);
});

test("opens an anime's voice actor and their anime", async ({ page }) => {
  await page.goto('/discover/title/anilist/anime/153518');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delicious in Dungeon');
  const character = page.locator('[data-character]').first();
  const voice = character.getByRole('list', { name: 'Voiced by' }).getByRole('link').first();
  await expect(voice).toContainText('JP');
  await voice.click();
  await expect(page).toHaveURL(/\/discover\/person\/anilist\/\d+$/);
  await expect(page.locator('[data-card] a').first()).toHaveAttribute(
    'href',
    /^\/discover\/title\/anilist\/anime\/\d+$/,
  );
});

test('says films and series need a TMDB key when the server has none', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('arrhub.mock.tmdb', 'off');
  });
  await page.goto('/discover');
  const notice = page.locator('[data-notice="tmdb"]');
  await expect(notice).toContainText('Films and series need a TMDB key');
  await expect(page.locator('[data-card]').first()).toContainText('Anime');

  await page.goto('/discover?type=series');
  await expect(notice).toBeVisible();
  await expect(page.getByText('Nothing to suggest')).toHaveCount(0);
  await notice.getByRole('link', { name: 'Open Settings' }).click();
  await expect(page).toHaveURL(/\/settings\/system$/);
});
