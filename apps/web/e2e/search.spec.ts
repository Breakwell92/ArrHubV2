import { expect, type Locator, type Page, test } from '@playwright/test';

const isPhone = () => test.info().project.name === 'phone';

/** Frieren in the mock, which has a shortlist, rejected releases and a failing indexer. */
const openFrieren = async (page: Page) => {
  await page.goto('/search');
  await page.getByRole('link', { name: /Frieren/ }).click();
  await expect(page).toHaveURL(/titleId=/);
  const titleId = new URL(page.url()).searchParams.get('titleId') ?? '';
  await expect(page.getByRole('heading', { level: 2, name: /Frieren/ })).toBeVisible();
  // The mock answers one indexer a second.
  await expect(page.getByText(/indexers have answered/)).toHaveCount(0, { timeout: 15_000 });
  // That is also true before the first one starts, so wait for the whole shortlist too.
  await expect(
    page.getByRole('region', { name: 'Shortlist' }).locator('[data-release]'),
  ).toHaveCount(3, { timeout: 15_000 });
  return titleId;
};

test('shows the shortlist, the failed indexer and the rejected releases', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const titleId = await openFrieren(page);
  await expect(page.getByRole('link', { name: /Back to Frieren/ })).toHaveAttribute(
    'href',
    `/library/${titleId}`,
  );
  await expect(page.getByRole('alert').filter({ hasText: 'An indexer failed' })).toContainText(
    'RuTor',
  );
  const shortlist = page.getByRole('region', { name: 'Shortlist' });
  await expect(shortlist.locator('[data-release]')).toHaveCount(3);
  await expect(shortlist.locator('[data-release]').first()).toContainText("V2's pick");
  // Cards on a phone, a table on a desktop.
  await expect(shortlist.getByRole('table')).toHaveCount(isPhone() ? 0 : 1);

  const rejected = page.getByRole('region', { name: 'Rejected' });
  await expect(rejected.locator('[data-release]')).toHaveCount(0);
  await rejected.getByRole('button', { name: /^Too big/ }).click();
  await expect(rejected.locator('[data-release]')).toHaveCount(1);
  await expect(rejected).toContainText('over 20 GB limit');
  expect(problems).toEqual([]);
});

test('shows a language badge on each release, and why in a drawer', async ({ page }) => {
  await openFrieren(page);
  const kinds = (within: Locator) =>
    within
      .getByTestId('language-badge')
      .evaluateAll((badges) =>
        badges.map((badge) => [badge.getAttribute('data-kind'), badge.getAttribute('data-match')]),
      );
  const shortlist = page.getByRole('region', { name: 'Shortlist' });
  await expect(shortlist.getByTestId('language-badge')).toHaveCount(3);
  expect(await kinds(shortlist)).toEqual([
    ['dual', 'match'],
    ['english', 'match'],
    ['unsure', 'no_match'],
  ]);
  await expect(shortlist.getByTestId('language-badge').first()).toContainText('94%');

  const rejected = page.getByRole('region', { name: 'Rejected' });
  await rejected.getByRole('button', { name: /^Wrong language/ }).click();
  await expect(rejected.getByTestId('language-badge')).toHaveCount(2);
  expect(await kinds(rejected)).toEqual([
    ['subtitles', 'no_match'],
    ['original', 'no_match'],
  ]);

  // The pick's drawer says why V2 picked it, and which stage decided its language.
  await shortlist.getByRole('button', { name: /^Language: Dual audio, 94% sure/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Why this language' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('[Judas] Frieren - S01E06');
  await expect(drawer.getByTestId('pick-reason')).toContainText('Picked by the AI model');
  await expect(drawer.getByTestId('pick-reason')).toContainText('41 times in 42');
  await expect(drawer.locator('[data-stage]')).toHaveCount(5);
  await expect(drawer.locator('[data-decided]')).toHaveAttribute('data-stage', 'indexer_metadata');
  await expect(drawer.locator('[data-decided]')).toContainText('Decided');
  await expect(drawer.locator('[data-stage="file_list"]')).toContainText('Not run');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);

  // The unsure one shows each stage that tried, and the AI's verdict that decided.
  await shortlist.getByRole('button', { name: /^Language: Unsure/ }).click();
  await expect(drawer.getByTestId('signal')).toHaveCount(3);
  await expect(drawer.locator('[data-decided]')).toHaveAttribute('data-stage', 'ai_judge');
  await expect(drawer.getByTestId('pick-reason')).toHaveCount(0);
});

test('grabs a release that is not the pick, after asking', async ({ page }) => {
  await openFrieren(page);
  await page.getByRole('button', { name: /^Grab \[Yameii\]/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText("This isn't V2's pick");
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: /^Grab \[Yameii\]/ }).click();
  await dialog.getByRole('button', { name: 'Grab', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Sent to the download client')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Grab \[Yameii\]/ })).toBeDisabled();
});

test('fits the screen, with controls big enough to touch', async ({ page }) => {
  await openFrieren(page);
  await page.getByRole('button', { name: /^Too big/ }).click();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  if (!isPhone()) return;
  for (const control of await page.locator('main a:visible, main button:visible').all()) {
    const box = await control.boundingBox();
    const name = (await control.textContent()) ?? '';
    expect(box?.height, name).toBeGreaterThanOrEqual(44);
    expect(box?.width, name).toBeGreaterThanOrEqual(44);
  }
});

test('lists titles to search for without one in the address', async ({ page }) => {
  await page.goto('/search');
  await page.getByRole('link', { name: /Dandadan/ }).click();
  await expect(page).toHaveURL(/\/search\?titleId=/);
  await expect(page.getByRole('heading', { level: 2, name: 'Dandadan' })).toBeVisible();
});
