import { expect, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

test('browses rows of titles and adds one in a tap', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto('/discover');
  await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('Trending');
  await expect(page.getByRole('heading', { name: /^Because you have / })).toHaveCount(1);

  const trending = page.getByRole('list', { name: 'Trending' });
  const arrival = trending.locator('[data-card]').filter({ hasText: 'Arrival' });
  await expect(arrival).toHaveAttribute('data-card', 'new');
  await arrival.getByRole('button', { name: 'Add Arrival' }).click();
  await expect(arrival).toContainText('Added');
  await expect(arrival).not.toHaveAttribute('data-card', 'new');

  // Its detail view now links to it in the library.
  await arrival.getByRole('link').click();
  await expect(page).toHaveURL(/\/discover\/title\/tmdb\/film\/329865$/);
  await page.getByRole('link', { name: 'Open in library' }).click();
  await expect(page).toHaveURL(/\/library\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Arrival');
  expect(problems).toEqual([]);
});

test('has a row for each genre further down', async ({ page }) => {
  await page.goto('/discover');
  const action = page.getByRole('list', { name: 'Top in Action', exact: true });
  await action.scrollIntoViewIfNeeded();
  await expect(action.locator('[data-card]').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Top in / }).last()).toHaveText('Top in Sci-Fi');
});

test('adds with options from the detail view, and filters by media type', async ({ page }) => {
  await page.goto('/discover');
  const sinners = page
    .getByRole('list', { name: 'Trending' })
    .locator('[data-card]')
    .filter({ hasText: 'Sinners' });
  await sinners.getByRole('link').click();
  await page.getByRole('button', { name: 'Add with options' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Add Sinners');
  await sheet.getByRole('button', { name: 'Add to library' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('link', { name: 'Open in library' })).toBeVisible();
  await page.goBack();
  await expect(sinners).toContainText('Added');

  if (isPhone()) {
    const dropdown = page.getByRole('combobox', { name: 'Media type' });
    await expect(dropdown).toHaveText('All types');
    await dropdown.click();
    await page.getByRole('option', { name: 'Anime', exact: true }).click();
    await expect(dropdown).toHaveText('Anime');
  } else {
    await page
      .getByRole('group', { name: 'Media type' })
      .getByRole('button', { name: 'Anime' })
      .click();
  }
  await expect(page).toHaveURL(/type=anime/);
  const details = await page.locator('[data-card]').allTextContents();
  expect(details.length).toBeGreaterThan(0);
  expect(details.every((text) => text.includes('Anime'))).toBe(true);
});

test('keeps cards a fixed size that snap as they scroll, without moving the page', async ({
  page,
}) => {
  await page.goto('/discover');
  const row = page.getByRole('list', { name: 'Trending' });
  const cards = row.locator('[data-card]');
  await expect(cards.first()).toBeVisible();
  const boxes = await cards.evaluateAll((all) =>
    all.map((card) => card.getBoundingClientRect()).map(({ width, height }) => ({ width, height })),
  );
  expect(new Set(boxes.map(({ width }) => width)).size).toBe(1);
  expect(new Set(boxes.map(({ height }) => height)).size).toBe(1);
  expect(await row.evaluate((list) => getComputedStyle(list).scrollSnapType)).toContain('x');
  await expect(row.locator('img').first()).toHaveAttribute('loading', 'lazy');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  // The row scrolls on its own.
  expect(await row.evaluate((list) => list.scrollWidth > list.clientWidth)).toBe(true);

  if (!isPhone()) return;
  for (const control of await page.locator('main button:visible').all()) {
    const box = await control.boundingBox();
    const name = (await control.getAttribute('aria-label')) ?? (await control.textContent());
    expect(box?.height, name ?? '').toBeGreaterThanOrEqual(36);
  }
  for (const add of await row.getByRole('button', { name: /^Add / }).all()) {
    const box = await add.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
});
