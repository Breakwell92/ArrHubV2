import { expect, type Page, test } from '@playwright/test';

const watchProblems = (page: Page) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  return problems;
};

/** Its label is shorter on a phone. */
const searchLink = (page: Page) =>
  page.getByRole('main').getByRole('link', { name: /^(Interactive search|Search)$/ });

const noSideScroll = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBe(0);
};

test('goes from an artist to an album and its tracks, and searches for it', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/music');
  const artists = page.getByRole('list', { name: 'Artists' }).getByRole('listitem');
  await expect(artists).toHaveCount(2);
  await noSideScroll(page);

  await artists.filter({ hasText: 'The Paper Lanterns' }).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: 'The Paper Lanterns' })).toBeVisible();
  const albums = page.getByRole('list', { name: 'Albums' }).getByRole('listitem');
  await expect(albums).toHaveCount(2);
  await noSideScroll(page);

  await albums.filter({ hasText: 'Static Bloom' }).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Static Bloom' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Tracks' }).getByRole('listitem')).toHaveCount(6);
  await noSideScroll(page);

  await searchLink(page).click();
  await expect(page).toHaveURL(/\/search\?titleId=/);
  await expect(page.getByText('Whole album')).toBeVisible();
  // The format and bitrate lead each music release.
  const encodings = page.locator('[data-encoding]:visible');
  await expect(encodings.first()).toBeVisible({ timeout: 15_000 });
  await expect(encodings.filter({ hasText: 'FLAC · 24-bit/96 kHz' })).not.toHaveCount(0);
  await noSideScroll(page);
  expect(problems).toEqual([]);
});

test('finds a track, and adds the album it is on', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/music/add');
  await page.getByRole('button', { name: 'A track' }).click();
  await page.getByRole('searchbox').fill('paper');
  const albums = page.getByRole('list', { name: 'Albums with Paper Moons' });
  await expect(albums.getByRole('listitem')).toHaveCount(3);
  await page.getByRole('button', { name: 'Show 2 more' }).click();
  await expect(albums.getByRole('listitem')).toHaveCount(5);
  await noSideScroll(page);

  await albums.getByRole('button', { name: 'Add Paper Moons (Album · 2021)' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('not only “Paper Moons”');
  await sheet.getByRole('button', { name: 'Add album' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Paper Moons' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('asks for the platform before searching for a game', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/games');
  const games = page.getByRole('list', { name: 'Games' }).getByRole('listitem');
  await expect(games).toHaveCount(3);
  await expect(games.filter({ hasText: 'Starfall Drift' })).toContainText('Switch');
  await noSideScroll(page);

  await games.filter({ hasText: 'Starfall Drift' }).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Starfall Drift' })).toBeVisible();
  await noSideScroll(page);
  await searchLink(page).click();
  await expect(page.getByText('Which platform should it look for?')).toBeVisible();
  await expect(page.locator('[data-release]')).toHaveCount(0);

  await page
    .locator('[aria-labelledby="platform-heading"] button', { hasText: 'Nintendo Switch' })
    .click();
  await expect(page).toHaveURL(/platform=switch/);
  const releases = page.locator('[data-release]:visible');
  await expect(releases.filter({ hasText: 'NSW' }).first()).toBeVisible({ timeout: 15_000 });
  await expect(releases.filter({ hasText: 'GOG' })).toHaveCount(0);
  await noSideScroll(page);
  expect(problems).toEqual([]);
});

test('saves a game to the device', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/games');
  await page.getByRole('link', { name: /Starfall Drift/ }).click();
  const started = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await started).suggestedFilename()).toBe('Starfall Drift.iso');
  await noSideScroll(page);
  expect(problems).toEqual([]);
});

test('adds a game on the platforms chosen', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/games/add?q=comet');
  await page.getByRole('button', { name: 'Add Copper Comet' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Folder')).toHaveValue('/media/games');
  await sheet.getByRole('button', { name: 'Add to library' }).click();
  await expect(sheet.getByText('Choose at least one platform.')).toBeVisible();
  await sheet.getByRole('button', { name: 'PlayStation 5', exact: true }).click();
  await sheet.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Copper Comet' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Platforms' })).toContainText('PlayStation 5');
  expect(problems).toEqual([]);
});

test('plays an album while going from screen to screen', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/music?view=albums');
  await page.getByRole('link', { name: /Static Bloom/ }).click();
  await page.getByRole('button', { name: 'Play Overture in Grey' }).click();
  const player = page.getByRole('region', { name: 'Music player' });
  await expect(player).toContainText('Overture in Grey');
  await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible();
  await noSideScroll(page);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link').first().click();
  await expect(player).toBeVisible();
  // The mock's file lasts three seconds, then the next track starts by itself.
  await expect(player).not.toContainText('Overture in Grey', { timeout: 15_000 });
  await player.getByRole('button', { name: 'Close the player' }).click();
  await expect(player).toBeHidden();
  expect(problems).toEqual([]);
});
