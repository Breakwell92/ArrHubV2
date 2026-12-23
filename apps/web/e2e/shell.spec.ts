import { expect, type Page, test } from '@playwright/test';

const screens = [
  ['/films', 'Films'],
  ['/tv', 'TV shows'],
  ['/music', 'Music'],
  ['/games', 'Games'],
  ['/discover', 'Discover'],
  ['/requests', 'Requests'],
  ['/search', 'Search'],
  ['/queue', 'Queue'],
  ['/calendar', 'Calendar'],
  ['/attention', 'Needs attention'],
  ['/chat', 'AI chat'],
  ['/health', 'Health'],
  ['/feedback', 'Feedback'],
  ['/settings', 'Settings'],
] as const;

const isPhone = () => test.info().project.name === 'phone';

const openScreen = async (page: Page, label: string) => {
  const navigation = page.getByRole('navigation', { name: 'Main' });
  await expect(navigation).toBeVisible();
  const link = page.getByRole('link', { name: new RegExp(`^${label}`) });
  if (isPhone() && !(await link.isVisible())) {
    await page.getByRole('button', { name: 'More' }).click();
  }
  await link.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};

test('opens every screen from the navigation', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  await page.goto('/');
  await expect(page).toHaveURL('/films');
  for (const [path, title] of screens) {
    await openScreen(page, title);
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page).toHaveTitle(`${title} · ArrHub`);
  }
  expect(problems).toEqual([]);
});

test('fits the screen, with controls big enough to touch', async ({ page }) => {
  for (const path of [
    ...screens.map(([path]) => path),
    '/settings/appearance',
    '/settings/people',
    '/sign-in',
    '/join#mock-invite',
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBe(0);
    if (!isPhone()) continue;
    for (const control of await page.locator('a:visible, button:visible, label:visible').all()) {
      const box = await control.boundingBox();
      const name = `${path}: ${(await control.textContent()) ?? ''}`;
      expect(box?.height, name).toBeGreaterThanOrEqual(44);
      expect(box?.width, name).toBeGreaterThanOrEqual(44);
    }
  }
});

test('shows every label in the bottom bar in full', async ({ page }) => {
  test.skip(!isPhone(), 'only phones have a bottom bar');
  await page.goto('/music');
  const links = page.getByRole('navigation', { name: 'Main' }).getByRole('link');
  await expect(links).toHaveText([/^Films/, /^TV shows/, /^Music/, /^Discover/, /^Queue/]);
  const cutOff = await links
    .locator('span.truncate')
    .evaluateAll((labels) =>
      labels
        .filter((label) => label.scrollWidth > label.clientWidth)
        .map((label) => label.textContent),
    );
  expect(cutOff).toEqual([]);
});

test('updates the attention count from live events', async ({ page }) => {
  await page.goto('/films');
  // On a phone, More counts what waits under it.
  const link = isPhone()
    ? page.getByRole('button', { name: 'More' })
    : page.getByRole('link', { name: /attention/i });
  await expect(link).toHaveText(/\d+$/);
  const count = async () => Number(/\d+$/.exec((await link.textContent()) ?? '')?.[0]);
  const before = await count();
  await page.evaluate(async () => {
    const list = await fetch('/api/attention?resolved=false');
    const { items } = (await list.json()) as { items: { id: string }[] };
    await fetch(`/api/attention/${items[0]?.id ?? ''}/actions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'dismiss' }),
    });
  });
  await expect.poll(count).toBeLessThan(before);
});

test('keeps the theme and accent after a reload, without a flash', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings/appearance');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('button', { name: 'Light' }).click();
  await page.getByRole('button', { name: 'Orange' }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');

  // Without the app's own script, what is left is the first paint.
  await page.route('**/src/main.ts*', (route) => route.abort());
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  const primary = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary'));
  expect(await primary()).toBe('#f97316');
});

test('collapses the sidebar and remembers it', async ({ page }) => {
  test.skip(isPhone(), 'phones have no sidebar');
  await page.goto('/films');
  const sidebar = page.getByRole('complementary');
  await page.getByRole('button', { name: 'Collapse' }).click();
  await expect(sidebar).toHaveCSS('width', '72px');
  await page.reload();
  await expect(sidebar).toHaveCSS('width', '72px');
  await page.getByRole('link', { name: 'Queue' }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Queue');
});
