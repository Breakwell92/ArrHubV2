import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

const pages = [
  ['/settings/indexers', 'Indexers'],
  ['/settings/game-categories', 'Game categories'],
  ['/settings/download-client', 'Download client'],
  ['/settings/quality', 'Quality and size'],
  ['/settings/language', 'Language'],
  ['/settings/ai', 'AI'],
  ['/settings/media-folders', 'Media folders'],
  ['/settings/plex', 'Plex'],
  ['/settings/import', 'Import from *arr apps'],
  ['/settings/library-folders', 'Library folders'],
  ['/settings/appearance', 'Appearance'],
  ['/settings/account', 'Account'],
  ['/settings/notifications', 'Notifications'],
  ['/settings/people', 'People'],
  ['/settings/remote-access', 'Remote access'],
  ['/settings/backup', 'Backup and restore'],
  ['/settings/feedback', 'Feedback'],
  ['/settings/system', 'System status'],
  ['/settings/updates', 'Updates'],
] as const;

const watchProblems = (page: Page) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  return problems;
};

test('lists the pages, as a list on a phone and beside the page on a desktop', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/settings');
  const list = page.getByRole('navigation', { name: 'Settings' });
  await expect(list.getByRole('link')).toHaveText([
    'Indexers',
    'Game categories',
    'Download client',
    'Quality and size',
    'Language',
    'AI',
    'Media folders',
    'Plex',
    'Import from *arr',
    'Library folders',
    'Appearance',
    'Account',
    'Notifications',
    'People',
    'Remote access',
    'Backup and restore',
    'Feedback',
    'System status',
    'Updates',
  ]);
  const firstPage = page.getByRole('heading', { level: 2, name: 'Indexers' });
  if (isPhone()) await expect(firstPage).toBeHidden();
  else await expect(firstPage).toBeVisible();

  for (const [path, heading] of pages) {
    if (isPhone()) await page.goto('/settings');
    await list
      .getByRole('link')
      .filter({ hasText: heading.replace(' apps', '') })
      .click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 2, name: heading, exact: true })).toBeVisible();
    // A phone shows the page alone, with a way back.
    if (isPhone()) {
      await expect(list).toBeHidden();
      await expect(page.getByRole('link', { name: 'All settings' })).toBeVisible();
    } else {
      await expect(list.getByRole('link', { name: heading.replace(' apps', '') })).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
  }
  expect(problems).toEqual([]);
});

test('keeps download client categories to its own, and the password hidden', async ({ page }) => {
  await page.goto('/settings/download-client');
  await expect(page.getByText('Saved. It is never shown again.')).toBeVisible();
  // The mock's categories are from before the rule, so they are refused at once.
  await expect(page.getByRole('alert').filter({ hasText: 'Radarr and Sonarr' })).toHaveCount(3);
  for (const [label, value] of [
    ['Films', 'arrhub-films'],
    ['Series', 'arrhub-series'],
    ['Anime', 'arrhub-anime'],
  ] as const) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Radarr and Sonarr' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved.');

  await page.getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByLabel('Password')).toHaveValue('');
  await page.getByRole('button', { name: 'Test connection and VPN' }).click();
  await expect(page.getByTestId('check-result')).toContainText('bound to wg0');
});

test('sets sizes in MB per minute, showing GB for a film and an episode', async ({ page }) => {
  await page.goto('/settings/quality');
  const webdl = page.locator('[data-size-limit="WEBDL-1080p"]');
  await expect(webdl.getByTestId('gb-preview')).toContainText('0.6–9.4 GB');
  await expect(webdl.getByTestId('gb-preview')).toContainText('0.2–3.5 GB');
  const maximum = webdl.getByRole('slider', { name: 'Maximum for WEBDL-1080p' });
  await maximum.focus();
  await page.keyboard.press('End');
  await expect(webdl.getByTestId('mb-per-minute')).toContainText('to no limit');
  await expect(webdl.getByTestId('gb-preview')).toContainText('0.6 GB and up');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved 1080p.' })).toBeVisible();
});

test('adds an indexer and tests it', async ({ page }) => {
  await page.goto('/settings/indexers');
  await page.getByRole('button', { name: 'Add indexer' }).click();
  await page.getByLabel('Name').fill('Jackett');
  await page.getByLabel('Torznab address').fill('http://192.168.1.10:9117/api/v2.0/indexers/all');
  await page.getByLabel('API key').fill('key');
  // The new indexer's form is below the saved ones.
  await page.getByRole('button', { name: 'Test', exact: true }).last().click();
  await expect(page.getByTestId('check-result')).toContainText('It works');
  await page.getByRole('button', { name: 'Add indexer' }).click();
  await expect(page.locator('[data-indexer="Jackett"]')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Added Jackett.' })).toBeVisible();
});

test('fits the screen, with controls big enough to touch', async ({ page }) => {
  for (const [path, heading] of pages) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 2, name: heading, exact: true })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBe(0);
    if (!isPhone()) continue;
    for (const control of await page.locator('main [role="switch"]:visible').all()) {
      const touchArea = await control.evaluate((element) => {
        const after = getComputedStyle(element, '::after');
        return element.getBoundingClientRect().height - 2 * parseFloat(after.top);
      });
      expect(touchArea, `${path}: switch`).toBeGreaterThanOrEqual(44);
    }
    // Switches are drawn small, with an invisible margin that takes the touch.
    const controls = page.locator('main a:visible, main button:visible:not([role="switch"])');
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      const name = `${path}: ${(await control.getAttribute('aria-label')) ?? (await control.textContent()) ?? ''}`;
      expect(box?.height, name).toBeGreaterThanOrEqual(44);
      expect(box?.width, name).toBeGreaterThanOrEqual(44);
    }
  }
});
