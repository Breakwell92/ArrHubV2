import { expect, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';
const card = (page: Page, kind: string) => page.locator(`[data-kind="${kind}"]`);
// On a phone it is under More, which counts it and the mock's one waiting request.
const badge = (page: Page) =>
  isPhone()
    ? page.getByRole('button', { name: 'More' })
    : page.getByRole('link', { name: /attention/i });

const count = (open: number) => {
  const shown = open + (isPhone() ? 1 : 0);
  return shown === 0 ? /\D$/ : new RegExp(`\\D${String(shown)}$`);
};

const openAttention = async (page: Page) => {
  await page.goto('/attention');
  // The mock has one open item of each of the eleven kinds.
  await expect(page.locator('[data-attention]')).toHaveCount(11);
};

test('counts what needs a choice on the nav, and follows each answer', async ({ page }) => {
  await openAttention(page);
  await expect(badge(page)).toHaveText(count(11));
  await card(page, 'disk_space_low').getByRole('button', { name: 'Dismiss' }).click();
  await expect(card(page, 'disk_space_low')).toHaveCount(0);
  await expect(badge(page)).toHaveText(count(10));
  await expect(page.getByTestId('announcement')).toHaveText('Dismissed: Disk space is low');
});

test('resolves each kind with one tap on its own action', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await openAttention(page);
  const answers: [string, string][] = [
    ['nothing_meets_requirements', 'Wait for a match'],
    ['ai_unreachable', 'Search again'],
    ['low_confidence', 'Search again'],
    ['approval_required', 'Grab this release'],
    ['failed_check', 'Search again'],
    ['vpn_check_failed', 'Check again'],
    ['indexer_failing', 'Try again'],
    ['disk_space_low', 'Dismiss'],
    ['library_mismatch', 'Search for a replacement'],
    ['media_folder_missing', 'Dismiss'],
    ['hard_links_unavailable', 'Dismiss'],
  ];
  for (const [kind, action] of answers) {
    const item = card(page, kind);
    await item.getByRole('button', { name: action, exact: true }).click();
    await expect(item, kind).toHaveCount(0);
  }
  await expect(page.getByText('Nothing needs you')).toBeVisible();
  await expect(badge(page)).toHaveText(count(0));
  expect(problems).toEqual([]);
});

test('shows the two nearest offers side by side, with the AI comparison', async ({ page }) => {
  await openAttention(page);
  const flow = card(page, 'nothing_meets_requirements');
  const offers = flow.locator('[data-offer]');
  await expect(offers).toHaveCount(2);
  await expect(offers.nth(0)).toContainText('WEB-DL 2160p');
  await expect(offers.nth(0)).toContainText('23.5 GB');
  await expect(offers.nth(0).getByTestId('over')).toHaveText('3.5 GB over');
  await expect(offers.nth(1)).toContainText('Remux 1080p');
  await expect(offers.nth(1)).toContainText('18 GB');
  const [left, right] = await Promise.all([
    offers.nth(0).boundingBox(),
    offers.nth(1).boundingBox(),
  ]);
  // Side by side, on a phone too.
  expect(Math.abs((left?.y ?? 0) - (right?.y ?? 1))).toBeLessThan(2);
  expect((right?.x ?? 0) - (left?.x ?? 0)).toBeGreaterThan(100);
  await expect(flow.getByTestId('message')).toHaveText(/The nearest are offered\.$/);
  await expect(flow.getByTestId('comparison')).toContainText('the Remux looks nearly as good');

  await offers
    .nth(1)
    .getByRole('button', { name: /^Grab / })
    .click();
  await expect(flow).toHaveCount(0);
  await expect(page.getByTestId('announcement')).toHaveText('Grabbed a release for Flow');
});

test('picks from the shortlist when the AI model did not answer', async ({ page }) => {
  await openAttention(page);
  const frieren = card(page, 'ai_unreachable');
  const rows = frieren.locator('[data-offer]');
  await expect(rows).toHaveCount(10);
  await expect(rows.getByTestId('language-badge')).toHaveCount(10);
  const name = '[EMBER] Frieren - S01E06 [1080p][Dual Audio][HEVC WEBRip]';
  await frieren.getByRole('button', { name: `Grab ${name}` }).click();
  await expect(frieren).toHaveCount(0);

  // The grab goes to the queue. The mock lives in the page, so this navigates within the app.
  await page.getByRole('link', { name: /^Queue/ }).click();
  await expect(page).toHaveURL(/\/queue$/);
  const grabbed = page.locator('[data-download]').filter({ hasText: 'Frieren' }).first();
  await expect(grabbed).toBeVisible();
  await grabbed.locator('button[aria-expanded]').click();
  await expect(page.getByText(name)).toBeVisible();
  if (isPhone()) await badge(page).click();
  await page.getByRole('link', { name: /attention/i }).click();
  await expect(page.locator('[data-attention]')).toHaveCount(10);
});

test('keeps an item and says why when its action fails', async ({ page }) => {
  await openAttention(page);
  const check = card(page, 'failed_check');
  // Its download has gone from qBittorrent, so there's nothing to keep.
  await check.getByRole('button', { name: 'Keep anyway' }).click();
  await expect(check.getByRole('alert')).toHaveText(
    "It couldn't be done: The download is no longer in qBittorrent, so there is nothing to import",
  );
  await expect(check).toHaveCount(1);
  await expect(badge(page)).toHaveText(count(11));
  // The other answers still work.
  await check.getByRole('button', { name: 'Search again' }).click();
  await expect(check).toHaveCount(0);
});

test('opens why a low-confidence release has its language', async ({ page }) => {
  await openAttention(page);
  const low = card(page, 'low_confidence');
  await expect(low.getByTestId('language-badge')).toHaveAttribute('data-kind', 'unsure');
  await low.getByRole('button', { name: /^Language: / }).click();
  const drawer = page.getByTestId('verdict-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('[Judas] Dandadan - S01E03');
});

test('fits the screen, with controls big enough to touch', async ({ page }) => {
  await openAttention(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  if (!isPhone()) return;
  for (const control of await page.locator('main button:visible').all()) {
    const box = await control.boundingBox();
    const name = (await control.getAttribute('aria-label')) ?? (await control.textContent());
    expect(box?.height, name ?? '').toBeGreaterThanOrEqual(44);
    expect(box?.width, name ?? '').toBeGreaterThanOrEqual(44);
  }
});

test('takes a missing library folder to the media folder settings', async ({ page }) => {
  await openAttention(page);
  const missing = card(page, 'media_folder_missing');
  await expect(missing.getByTestId('message')).toHaveText(/^Choose an anime folder/);
  await missing.getByRole('link', { name: 'Choose folders' }).click();
  await expect(page).toHaveURL(/\/settings\/media-folders$/);
});
