import { expect, type Page, test } from '@playwright/test';

const noSideScroll = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBe(0);
};

const openTitle = async (page: Page, type: string, name: RegExp) => {
  await page.goto(`/library?type=${type}`);
  await page.getByRole('link', { name }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
};

test('plays an episode in the browser, with its tracks', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await openTitle(page, 'anime', /Frieren/);
  await page.getByRole('link', { name: 'Play S01E01' }).click();
  await expect(page).toHaveURL(/\/play\//);

  // In mock mode every file streams as a tiny real video, so the browser loads it.
  const video = page.getByTestId('player');
  await expect(video).toBeVisible();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.duration))
    .toBeGreaterThan(0);
  await expect(page.getByLabel('Audio')).toContainText('English');
  await expect(page.getByLabel('Subtitles')).toBeVisible();
  await expect(page.getByTestId('speed-note')).toContainText('Tailscale');
  await noSideScroll(page);
  expect(problems).toEqual([]);
});

test('says a film is download only, and saves it', async ({ page }) => {
  await openTitle(page, 'film', /Dune/);
  await page.getByRole('link', { name: 'Play', exact: true }).first().click();
  const card = page.getByTestId('download-only');
  await expect(card).toContainText('TrueHD audio');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await noSideScroll(page);

  const save = card.getByRole('link', { name: /Save to this device/ });
  await expect(save).toHaveAttribute('download', 'Dune: Part Two (2024).mkv');
  await expect(save).toHaveAttribute('href', /\/api\/files\/.+\/download\?signature=/);

  await card.getByRole('button', { name: 'Try playing anyway' }).click();
  await expect(page.getByTestId('player')).toBeVisible();
});

test('opens the download screen for a film, with the speed estimate', async ({ page }) => {
  await openTitle(page, 'film', /Dune/);
  await page.getByRole('link', { name: 'Download', exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Save to this device');
  await expect(page.getByTestId('file-name')).toHaveText('Dune: Part Two (2024).mkv');
  await expect(page.getByTestId('speed-note')).toContainText(/At 20 Mbit\/s this takes about/);
  await noSideScroll(page);
});

test('saves a season one episode after another', async ({ page }) => {
  await openTitle(page, 'series', /Andor/);
  await page.getByRole('link', { name: 'Download Season 1' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Save Andor Season 1 to this device',
  );
  const files = page.locator('[data-season-file]');
  await expect(files).toHaveCount(12);
  await noSideScroll(page);

  await page.getByRole('button', { name: 'Save all 12 episodes' }).click();
  const progress = page.getByTestId('season-progress');
  await expect(progress).toHaveText('File 1 of 12 started');
  await expect(progress).toHaveText('File 2 of 12 started', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Carry on' })).toBeVisible();

  // Leaving and coming back carries on from the same place.
  await page.reload();
  await expect(progress).toHaveText('File 2 of 12 started');
});

test('hands a file browsers cannot play to VLC', async ({ page }) => {
  await openTitle(page, 'film', /Dune/);
  await page.getByRole('link', { name: 'Play', exact: true }).first().click();
  const vlc = page.getByTestId('download-only').getByTestId('open-in-vlc');
  await expect(vlc).toContainText('Open Network Stream');
  await expect(vlc).toContainText('over Tailscale');

  if (test.info().project.name === 'phone') {
    // The phone project is a Pixel, so VLC for Android opens from an intent link.
    await expect(vlc).toHaveAttribute('data-platform', 'android');
    await expect(vlc.getByRole('link', { name: 'Open in VLC' })).toHaveAttribute(
      'href',
      /^intent:\/\/localhost:\d+\/api\/files\/.+\/stream\?signature=.+#Intent;scheme=http;package=org\.videolan\.vlc;type=video\/\*;S\.title=Dune.+;end$/,
    );
  } else {
    const download = page.waitForEvent('download');
    await vlc.getByRole('button', { name: 'Open in VLC' }).click();
    const playlist = await download;
    // The browser swaps characters that file systems refuse, such as the colon on Windows.
    expect(playlist.suggestedFilename()).toMatch(/^Dune. Part Two \(2024\)\.m3u$/);
    const stream = await playlist.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    expect(text).toMatch(
      /^#EXTM3U\n#EXTINF:-1,Dune: Part Two \(2024\)\.mkv\nhttp:\/\/localhost:\d+\/api\/files\/.+\/stream\?signature=\S+\n$/,
    );
  }
});

test('offers a whole season in VLC on a computer only', async ({ page }) => {
  await openTitle(page, 'series', /Andor/);
  await page.getByRole('link', { name: 'Download Season 1' }).click();
  await expect(page.locator('[data-season-file]')).toHaveCount(12);
  const play = page.getByRole('button', { name: 'Play season in VLC' });
  if (test.info().project.name === 'phone') {
    await expect(play).toHaveCount(0);
    return;
  }
  const download = page.waitForEvent('download');
  await play.click();
  expect((await download).suggestedFilename()).toBe('Andor Season 1.m3u');
});
