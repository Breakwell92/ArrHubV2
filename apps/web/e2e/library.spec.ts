import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

/** Picks from the sort or the filter menu. */
const pick = async (page: Page, menu: 'Sort' | 'Filter by status', choice: string) => {
  await page.getByRole('button', { name: new RegExp(`^${menu}:`) }).click();
  await page.getByRole('menuitemradio', { name: choice, exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
};

const titles = (page: Page) => page.getByRole('list', { name: 'Titles' }).getByRole('listitem');

const noSideScroll = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBe(0);
};

test('keeps films and TV shows apart, each with its own sort and filter', async ({ page }) => {
  await page.goto('/films');
  await expect(page.getByRole('searchbox')).toHaveAttribute('placeholder', 'Filter 5 films…');
  // An anime film is with the films, and an anime series with the shows.
  await expect(titles(page).filter({ hasText: 'Look Back' })).toHaveCount(1);
  await expect(titles(page).filter({ hasText: 'Dandadan' })).toHaveCount(0);

  await pick(page, 'Sort', 'Year');
  await pick(page, 'Filter by status', 'Wanted');
  await expect(page.getByRole('button', { name: 'Filter by status: Wanted' })).toBeVisible();
  for (const text of await titles(page).allTextContents()) expect(text).toContain('Wanted');

  const main = page.getByRole('navigation', { name: 'Main' });
  await main.getByRole('link', { name: 'TV shows' }).click();
  await expect(page).toHaveURL('/tv');
  await expect(page.getByRole('searchbox')).toHaveAttribute('placeholder', 'Filter 5 shows…');
  await expect(titles(page).filter({ hasText: 'Dandadan' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Filter by status: All' })).toBeVisible();

  await page.goto('/films');
  await expect(page.getByRole('button', { name: 'Sort: Year' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Filter by status: Wanted' })).toBeVisible();
});

test('shows posters or a list, and clears a filter that matches nothing', async ({ page }) => {
  await page.goto('/films');
  await expect(titles(page)).toHaveCount(5);
  await pick(page, 'Sort', 'List');
  await expect(titles(page).first().getByRole('link')).toBeVisible();
  await noSideScroll(page);

  await page.getByRole('searchbox', { name: 'Filter films by name' }).fill('nothing like this');
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(titles(page)).toHaveCount(5);
});

/** Two fingers on the posters, moved from one distance apart to another. */
const pinch = async (page: Page, from: number, to: number) => {
  const cdp = await page.context().newCDPSession(page);
  const fingers = (apart: number) => [
    { x: 180, y: 300 - apart / 2, id: 0 },
    { x: 180, y: 300 + apart / 2, id: 1 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(from) });
  for (let step = 1; step <= 10; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: fingers(from + ((to - from) * step) / 10),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

const perRow = (page: Page) =>
  page
    .getByRole('list', { name: 'Titles' })
    .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);

test('pinching changes how many posters fit in a row, and remembers it', async ({ page }) => {
  test.skip(!isPhone(), 'Needs a touch screen');
  await page.goto('/films');
  await expect(titles(page)).toHaveCount(5);
  expect(await perRow(page)).toBe(4);

  await pinch(page, 100, 135);
  await expect.poll(() => perRow(page)).toBe(3);
  await pinch(page, 100, 300);
  await expect.poll(() => perRow(page)).toBe(2);
  // The page itself isn't zoomed, and the pinch didn't open a title.
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
  await expect(page).toHaveURL('/films');
  await noSideScroll(page);

  await pinch(page, 300, 60);
  await expect.poll(() => perRow(page)).toBe(5);
  await noSideScroll(page);

  await page.goto('/tv');
  await expect(titles(page)).toHaveCount(5);
  expect(await perRow(page)).toBe(5);
});

test('keeps the round button on a phone clear of the last row and the bar', async ({ page }) => {
  test.skip(!isPhone(), 'A desktop has the button beside the heading');
  await page.setViewportSize({ width: 360, height: 420 });
  await page.goto('/films');
  await expect(titles(page)).toHaveCount(5);
  await titles(page).last().scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  const button = await page.getByRole('link', { name: 'Add a film' }).boundingBox();
  const last = await titles(page).last().boundingBox();
  const bar = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
  if (!button || !last || !bar) throw new Error('something is not on the screen');
  expect(last.y + last.height).toBeLessThanOrEqual(button.y);
  expect(button.y + button.height).toBeLessThanOrEqual(bar.y);
});

test('leads the old library address to the films', async ({ page }) => {
  await page.goto('/library');
  await expect(page).toHaveURL('/films');
});

test('opens a series, changes its monitoring, and goes back to the shows', async ({ page }) => {
  await page.goto('/tv');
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

  await page.getByRole('button', { name: 'TV shows' }).click();
  await expect(page).toHaveURL('/tv');
});

test('adds a title and opens it', async ({ page }) => {
  await page.goto('/tv');
  await page.getByRole('link', { name: 'Add a TV show' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a TV show');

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
    .getByRole('link', { name: 'TV shows' })
    .click();
  await page.getByRole('searchbox', { name: 'Filter shows by name' }).fill('bear');
  await expect(titles(page)).toHaveCount(1);
});

test('a downloaded film has no search but a replacement, and folds its settings', async ({
  page,
}) => {
  await page.goto('/films');
  await page.getByRole('link', { name: /Dune: Part Two/ }).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Play', exact: true }).first()).toBeVisible();
  await expect(main.getByRole('link', { name: /^(Interactive search|Search)$/ })).toHaveCount(0);
  await expect(main.getByRole('button', { name: /^(Auto search|Search auto)/ })).toHaveCount(0);

  await expect(page.getByRole('switch', { name: 'Monitored' })).toHaveCount(0);
  await main.getByRole('button', { name: /^Settings/ }).click();
  await expect(page.getByRole('switch', { name: 'Monitored' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Cast' }).getByRole('listitem')).not.toHaveCount(0);
  await noSideScroll(page);

  await main.getByRole('link', { name: 'Find a replacement' }).click();
  await expect(page).toHaveURL(/\/search\?titleId=/);
});
