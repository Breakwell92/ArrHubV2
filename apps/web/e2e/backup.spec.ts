import { expect, type Page, test } from '@playwright/test';

const card = (page: Page, heading: string) =>
  page.locator('[data-slot="card"]').filter({
    has: page.getByRole('heading', { level: 2, name: heading, exact: true }),
  });

const rows = (page: Page) => card(page, 'Backup and restore').locator('[data-backup]');

test.beforeEach(async ({ page }) => {
  await page.goto('/settings/backup');
  await expect(
    page.getByRole('heading', { level: 2, name: 'Backup and restore', exact: true }),
  ).toBeVisible();
});

test('lists the backups, and backs up now', async ({ page }) => {
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).nth(3)).toContainText('newer than this server');
  await expect(
    rows(page)
      .nth(3)
      .getByRole('button', { name: /Restore/ }),
  ).toBeDisabled();

  await card(page, 'Backup and restore').getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByTestId('backup-status')).toHaveText(
    'Backed up, without passwords and keys, as no passphrase is set.',
  );
  await expect(rows(page)).toHaveCount(5);
});

test('saves the schedule', async ({ page }) => {
  const schedule = card(page, 'Schedule');
  await expect(schedule.getByLabel('Folder')).toHaveValue('/srv/backups/arrhub');
  await schedule.getByLabel('How often').selectOption({ label: 'Every week' });
  await schedule.getByLabel('Backups to keep').fill('3');
  await expect(page.getByTestId('schedule-status')).toHaveText('Not saved yet');
  await schedule.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('schedule-status')).toHaveText('Saved.');
});

test('holds a passphrase for the session in a field that empties', async ({ page }) => {
  const passphrase = card(page, 'Passphrase');
  const field = passphrase.getByLabel('Passphrase for this session');
  await expect(field).toHaveAttribute('type', 'password');
  await field.fill('correct horse battery');
  await passphrase.getByRole('button', { name: 'Use it' }).click();
  await expect(page.getByTestId('passphrase-state')).toContainText('until ArrHub restarts');
  await expect(field).toHaveValue('');
  await passphrase.getByRole('button', { name: 'Forget it' }).click();
  await expect(page.getByTestId('passphrase-state')).toHaveText(
    'Scheduled backups leave passwords and keys out.',
  );
});

test('restores a backup with its passphrase, and asks for a restart', async ({ page }) => {
  await rows(page)
    .first()
    .getByRole('button', { name: /Restore/ })
    .click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('heading', { name: 'Restore this backup?' })).toBeVisible();

  await dialog.getByLabel('Passphrase').fill('wrong passphrase');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(dialog.getByRole('alert')).toContainText("doesn't match");

  await dialog.getByLabel('Passphrase').fill('correct horse battery');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('restore-result')).toContainText(
    'Restart ArrHub to finish the restore',
  );
  await expect(page.getByTestId('restore-pending')).toBeVisible();
});

test('restores without the passphrase, and lists what it left out', async ({ page }) => {
  await rows(page)
    .nth(1)
    .getByRole('button', { name: /Restore/ })
    .click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByLabel('Passphrase')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByTestId('restore-result')).toContainText('Download client password');
});
