import { expect, type Page, test } from '@playwright/test';

const card = (page: Page, heading: string) =>
  page.locator('[data-slot="card"]').filter({
    has: page.getByRole('heading', { level: 2, name: heading, exact: true }),
  });

/**
 * Leaves the page and comes back within the app, so it loads again from the mock, which keeps
 * what was saved until the browser reloads.
 */
const revisit = async (page: Page) => {
  const list = page.getByRole('navigation', { name: 'Settings' });
  if (test.info().project.name === 'phone') {
    await page.getByRole('link', { name: 'All settings' }).click();
  } else {
    await list.getByRole('link', { name: 'Language', exact: true }).click();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Language', exact: true }),
    ).toBeVisible();
  }
  await expect(page.getByRole('heading', { level: 2, name: 'Local AI' })).toBeHidden();
  await list.getByRole('link', { name: 'AI', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Local AI' })).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await page.goto('/settings/ai');
  await expect(page.getByRole('heading', { level: 2, name: 'AI', exact: true })).toBeVisible();
});

test('says what the AI sees, and never TMDB titles', async ({ page }) => {
  const note = page.getByTestId('ai-privacy');
  await expect(note.getByRole('listitem')).toHaveText([
    'Release names',
    'Indexer details',
    'File lists',
    'Your own settings and choices',
    'Titles or descriptions from TMDB',
    'Keys or passwords',
    'File paths',
  ]);
});

test('saves the local endpoint, with its key in an empty password field', async ({ page }) => {
  const local = card(page, 'Local AI');
  await expect(local.getByLabel('Address')).toHaveValue('http://127.0.0.1:11434/v1');
  const key = local.getByLabel('API key');
  await expect(key).toHaveAttribute('type', 'password');
  await expect(key).toHaveValue('');

  await local.getByLabel('Model').fill('qwen3:32b');
  await key.fill('sk-test');
  await local.getByLabel('Timeout in seconds').fill('45');
  await expect(local.getByTestId('local-status')).toHaveText('Not saved yet');
  await local.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(local.getByTestId('local-status')).toHaveText('Saved.');
  await expect(local.getByText('Saved. It is never shown again.')).toBeVisible();

  // Still there after leaving the page, with the key still hidden.
  await revisit(page);
  await expect(card(page, 'Local AI').getByLabel('Model')).toHaveValue('qwen3:32b');
  await expect(card(page, 'Local AI').getByLabel('Timeout in seconds')).toHaveValue('45');
});

test('tests the local connection, both working and not', async ({ page }) => {
  const local = card(page, 'Local AI');
  const test = local.getByRole('button', { name: 'Test connection' });
  await test.click();
  await expect(local.getByTestId('check-result')).toContainText('It works');
  await expect(local.getByTestId('check-result')).toContainText('qwen3:14b answered');

  await local.getByLabel('Address').fill('http://model.invalid/v1');
  await test.click();
  await expect(local.getByTestId('check-result')).toContainText('It did not work');
  await expect(local.getByTestId('check-result')).toContainText('Could not reach model.invalid');
  // Testing saves nothing.
  await expect(local.getByTestId('local-status')).toHaveText('Not saved yet');
});

test('chooses a frontier model as the fallback, or no AI', async ({ page }) => {
  const fallback = card(page, 'Fallback');
  await expect(fallback.getByRole('radio', { name: /No AI/ })).toBeChecked();
  await expect(fallback.getByLabel('Address')).toBeHidden();

  await fallback.getByText('A frontier model').click();
  await expect(fallback.getByLabel('API', { exact: true })).toHaveValue('anthropic');
  await fallback.getByRole('button', { name: 'Test connection' }).click();
  await expect(fallback.getByTestId('check-result')).toContainText('The API key was refused');

  await fallback.getByLabel('API key', { exact: true }).fill('sk-test');
  await fallback.getByRole('button', { name: 'Test connection' }).click();
  await expect(fallback.getByTestId('check-result')).toContainText('It works');
  await fallback.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(fallback.getByTestId('fallback-status')).toHaveText('Saved.');
  await expect(fallback.getByText('Saved. It is never shown again.')).toBeVisible();

  await revisit(page);
  const again = card(page, 'Fallback');
  await expect(again.getByRole('radio', { name: /A frontier model/ })).toBeChecked();
  await again.getByText('No AI').click();
  await again.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(again.getByTestId('fallback-status')).toHaveText('Saved.');
  await expect(again.getByLabel('Address')).toBeHidden();
});

test('saves the behaviour toggles as they change', async ({ page }) => {
  const behaviour = card(page, 'Behaviour');
  await expect(behaviour.getByRole('radio', { name: /Grab when confident/ })).toBeChecked();
  const closest = behaviour.getByRole('switch', { name: 'Auto-pick closest match' });
  await expect(closest).toBeChecked();

  await behaviour.getByText('Always ask').click();
  await expect(behaviour.getByTestId('behaviour-status')).toHaveText('Saved.');
  await closest.click();
  await expect(closest).not.toBeChecked();
  await expect(behaviour.getByTestId('behaviour-status')).toHaveText('Saved.');

  await revisit(page);
  const again = card(page, 'Behaviour');
  await expect(again.getByRole('radio', { name: /Always ask/ })).toBeChecked();
  await expect(again.getByRole('switch', { name: 'Auto-pick closest match' })).not.toBeChecked();
});

test('rotates the MCP token and shows it only once', async ({ page }) => {
  const mcp = card(page, 'MCP server');
  await expect(mcp.getByTestId('mcp-token-state')).toContainText('No token yet');
  await mcp.getByRole('button', { name: 'Make a token' }).click();
  const shown = mcp.getByRole('textbox', { name: 'New MCP token' });
  await expect(shown).toHaveValue('mock-mcp-token-1');
  await expect(mcp.getByTestId('mcp-token-state')).toContainText('A token is set');
  await mcp.getByRole('button', { name: 'Done' }).click();
  await expect(shown).toBeHidden();

  await mcp.getByRole('button', { name: 'Rotate token' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('The old token stops working at once');
  await dialog.getByRole('button', { name: 'Rotate token' }).click();
  await expect(dialog).toBeHidden();
  await expect(shown).toHaveValue('mock-mcp-token-2');

  // Once the page is left, it is gone for good.
  await revisit(page);
  await expect(card(page, 'MCP server').getByTestId('mcp-token-state')).toContainText(
    'A token is set',
  );
  await expect(page.getByText('mock-mcp-token-2')).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'New MCP token' })).toBeHidden();
});

test('switches the MCP server between home network only and anywhere', async ({ page }) => {
  const mcp = card(page, 'MCP server');
  const home = mcp.getByRole('switch', { name: 'Home network only' });
  await expect(home).toBeChecked();
  await home.click();
  await expect(home).not.toBeChecked();
  await expect(mcp.getByTestId('mcp-status')).toHaveText('Saved: from anywhere it can reach.');
  await home.click();
  await expect(home).toBeChecked();
  await expect(mcp.getByTestId('mcp-status')).toHaveText('Saved: home network only.');
});
