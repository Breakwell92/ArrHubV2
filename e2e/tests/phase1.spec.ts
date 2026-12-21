// The phase 1 gate: for a film, a series episode and an anime episode, search, grab the top
// pick, watch the download finish and import, then play and download the file.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { mediaFolders, stackContext } from '../src/context.js';
import { fileNameOf } from '../src/releases.js';
import type { TestRelease } from '../src/releases.js';
import type { SeededTitle } from '../src/seed.js';

type Kind = keyof typeof mediaFolders;

const seeded = (kind: Kind): SeededTitle => {
  const found = stackContext().titles.find(({ release }) => release.mediaType === kind);
  if (!found) throw new Error(`No ${kind} was seeded`);
  return found;
};

const libraryPath = (release: TestRelease) =>
  join(stackContext().mediaDir, mediaFolders[release.mediaType as Kind], ...release.libraryPath);

/** Waits for every indexer, then grabs V2's pick, which must be the test release. */
async function grabTopPick(page: Page, release: TestRelease) {
  await expect(page.getByRole('button', { name: 'Search again' })).toBeEnabled({ timeout: 90_000 });
  const top = page.getByRole('region', { name: 'Shortlist' }).locator('[data-release]').first();
  await expect(top).toContainText(release.releaseName);
  await expect(top).toContainText("V2's pick");
  await top.getByRole('button', { name: `Grab ${release.releaseName}` }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(release.releaseName);
  await dialog.getByRole('button', { name: 'Grab', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Sent to the download client')).toBeVisible();
}

/** Follows the download in the queue until it is all there and imported. */
async function followQueue(page: Page, release: TestRelease) {
  await page.getByRole('link', { name: 'Open the queue' }).click();
  await expect(page).toHaveURL(/\/queue$/);
  const row = page.locator('[data-download]').filter({ hasText: release.title });
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100', {
    timeout: 120_000,
  });
  await expect(row.getByTestId('status')).toHaveText('Imported', { timeout: 30_000 });
}

/** The file is in the library under its new name, as a hard link to the download. */
async function checkImport(request: APIRequestContext, { release, titleId }: SeededTitle) {
  const response = await request.get(`/api/library/${titleId}`);
  expect(response.ok()).toBe(true);
  const detail = (await response.json()) as { files: { path: string }[] };
  expect(detail.files.map(({ path }) => path)).toEqual([libraryPath(release)]);
  const imported = await stat(libraryPath(release));
  const downloaded = await stat(join(stackContext().dir, 'downloads', fileNameOf(release)));
  expect(imported.ino).toBe(downloaded.ino);
  expect(imported.nlink).toBeGreaterThanOrEqual(2);
}

/** Opens the file from its title, then checks the stream takes a range and the download answers. */
async function playAndDownload(page: Page, { release, titleId }: SeededTitle) {
  const fileName = release.libraryPath.at(-1) ?? '';
  const { size } = await stat(libraryPath(release));
  await page.goto(`/library/${titleId}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(release.title);
  const files = page.getByRole('button', { name: /^Files/ });
  if ((await files.getAttribute('aria-expanded')) === 'false') await files.click();
  await expect(page.getByText(fileName, { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Play', exact: true }).first().click();
  await expect(page).toHaveURL(/\/play\//);

  // Browsers don't play MKV, so the player offers the file to save, or to try anyway.
  const card = page.getByTestId('download-only');
  await expect(card).toContainText('MKV container');
  const save = card.getByRole('link', { name: /^Save to this device/ });
  await expect(save).toHaveAttribute('download', fileName);
  const downloadUrl = (await save.getAttribute('href')) ?? '';
  const download = await page.request.get(downloadUrl);
  expect(download.status()).toBe(200);
  expect(download.headers()['content-disposition']).toContain(`filename="${fileName}"`);
  expect((await download.body()).length).toBe(size);

  await card.getByRole('button', { name: 'Try playing anyway' }).click();
  const video = page.getByTestId('player');
  await expect(video).toHaveAttribute('src', /\/api\/files\/.+\/stream\?signature=/);
  const streamUrl = (await video.getAttribute('src')) ?? '';
  const part = await page.request.get(streamUrl, { headers: { range: 'bytes=100-199' } });
  expect(part.status()).toBe(206);
  expect(part.headers()['content-range']).toBe(`bytes 100-199/${String(size)}`);
  expect((await part.body()).length).toBe(100);
}

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
});
test.afterEach(() => {
  expect(problems).toEqual([]);
});

test('film: find, grab, import, play and download', async ({ page }) => {
  const film = seeded('film');
  await page.goto('/library?type=film');
  await page
    .getByRole('link', { name: /Test Film/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Test Film');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^(Interactive search|Search)$/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/search\\?titleId=${film.titleId}`));

  await grabTopPick(page, film.release);
  await followQueue(page, film.release);
  await checkImport(page.request, film);
  await playAndDownload(page, film);
});

for (const kind of ['series', 'anime'] as const) {
  test(`${kind} episode: find, grab, import, play and download`, async ({ page }) => {
    const episode = seeded(kind);
    await page.goto(`/search?titleId=${episode.titleId}&episodeId=${episode.episodeId ?? ''}`);
    const heading = page.getByRole('heading', {
      level: 2,
      name: new RegExp(episode.release.title),
    });
    await expect(heading).toBeVisible();

    await grabTopPick(page, episode.release);
    await followQueue(page, episode.release);
    await checkImport(page.request, episode);
    await playAndDownload(page, episode);
  });
}
