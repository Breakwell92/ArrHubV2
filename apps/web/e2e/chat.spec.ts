import { expect, type Page, test } from '@playwright/test';

/*
 * The AI chat against the mock's scripted conversation. The mock lives in the page, so a real
 * reload forgets the conversation; leaving the chat and coming back loads it from the mock the
 * same way a reload does with a real server.
 */

const isPhone = () => test.info().project.name === 'phone';

const panel = (page: Page) => page.getByTestId('chat-panel');
const box = (page: Page) => panel(page).getByLabel('Message to the AI');

const send = async (page: Page, text: string) => {
  await box(page).fill(text);
  await box(page).press('Enter');
};

const waitForAnswer = async (page: Page) => {
  await expect(panel(page).getByRole('button', { name: 'Stop' })).toBeHidden({ timeout: 10_000 });
};

const openChat = async (page: Page) => {
  await page.goto('/chat');
  await expect(panel(page).getByTestId('chat-empty')).toBeVisible();
};

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
});
test.afterEach(() => {
  expect(problems).toEqual([]);
});

test('streams the answer, with a stop button while it runs', async ({ page }) => {
  await openChat(page);
  // On a phone the chat fills the screen.
  if (isPhone()) {
    expect((await panel(page).boundingBox())?.width).toBe(360);
  }
  // Notes each length the answer has on screen.
  await page.evaluate(() => {
    const lengths = new Set<number>();
    Object.assign(window, { answerLengths: lengths });
    new MutationObserver(() => {
      const answer = document.querySelector('[data-testid="assistant-message"]');
      if (answer) lengths.add(answer.textContent.length);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await send(page, 'hello');
  await expect(box(page)).toHaveValue('');
  await expect(panel(page).getByTestId('user-message')).toHaveText('hello');
  await expect(panel(page).getByRole('button', { name: 'Stop' })).toBeVisible();
  const answer = panel(page).getByTestId('assistant-message');
  await expect(answer).toContainText('"grab the first film"');
  await waitForAnswer(page);
  await expect(panel(page).getByRole('button', { name: 'Send' })).toBeVisible();
  // It came piece by piece, not all at the end.
  const lengths = await page.evaluate(
    () => (window as unknown as { answerLengths: Set<number> }).answerLengths.size,
  );
  expect(lengths).toBeGreaterThan(5);
});

test('asks before a grab, and grabs on Yes', async ({ page }) => {
  await openChat(page);
  await send(page, 'grab the first film');
  const release = panel(page).getByTestId('release-row');
  await expect(release.getByTestId('release-name')).toHaveText(
    'Example.Film.2024.1080p.WEB-DL.DDP5.1.H.264-MOCK',
  );
  await expect(release.getByTestId('language-badge')).toHaveAttribute('data-match', 'match');
  await expect(release.getByTestId('picked')).toBeVisible();

  const confirm = panel(page).getByTestId('confirm-card');
  await expect(confirm.getByTestId('confirm-message')).toContainText('Grab this release?');
  await expect(confirm.getByTestId('confirm-countdown')).toHaveText(/^[12]:\d\d$/);
  // Nothing is grabbed yet.
  await expect(panel(page).getByTestId('grabbed')).toHaveCount(0);

  await confirm.getByRole('button', { name: 'Yes' }).click();
  await expect(confirm).toHaveAttribute('data-outcome', 'accepted');
  await expect(confirm.getByTestId('confirm-outcome')).toHaveText('You said yes.');
  await expect(panel(page).getByTestId('grabbed')).toContainText('Grabbed');
  await waitForAnswer(page);
  await expect(panel(page).getByTestId('assistant-message').last()).toContainText('on its way');
});

test('changes nothing on No', async ({ page }) => {
  await openChat(page);
  await send(page, 'download the first film');
  const confirm = panel(page).getByTestId('confirm-card');
  await confirm.getByRole('button', { name: 'No' }).click();
  await expect(confirm).toHaveAttribute('data-outcome', 'declined');
  await expect(confirm.getByRole('button', { name: 'Yes' })).toHaveCount(0);
  await expect(panel(page).getByTestId('tool-text')).toHaveText(
    'The user did not confirm, so nothing changed.',
  );
  await waitForAnswer(page);
  await expect(panel(page).getByTestId('assistant-message').last()).toContainText(
    "I didn't grab it",
  );
  await expect(panel(page).getByTestId('grabbed')).toHaveCount(0);
});

test('shows library titles by name, linked to the library', async ({ page }) => {
  await openChat(page);
  await send(page, 'what do I have?');
  const rows = panel(page).getByTestId('title-row');
  await expect(rows).toHaveCount(3);
  for (const row of await rows.all()) {
    await expect(row.getByTestId('title-name')).toHaveText(/\S/);
    await expect(row.getByTestId('title-name')).not.toHaveText('Not in your library');
    await expect(row.getByRole('link')).toHaveAttribute('href', /^\/library\//);
  }
  await waitForAnswer(page);
});

test('says clearly when no AI is set up', async ({ page }) => {
  await openChat(page);
  // As the AI settings' Remove does. A page load would bring the mock's model back.
  await page.evaluate(async () => {
    await fetch('/api/ai/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ local: null }),
    });
  });
  await send(page, 'hello');
  await expect(panel(page).getByTestId('chat-notice')).toHaveAttribute('data-tone', 'unavailable');
  await expect(panel(page).getByTestId('chat-notice')).toContainText(
    'AI is unavailable: No AI is set up',
  );
  const alert = panel(page).getByTestId('chat-unavailable');
  await expect(alert).toContainText('AI is unavailable');
  await expect(alert.getByRole('link', { name: 'Open the AI settings' })).toHaveAttribute(
    'href',
    '/settings/ai',
  );
  await expect(box(page)).toBeDisabled();
});

test('says when the AI breaks off part way', async ({ page }) => {
  await openChat(page);
  await send(page, 'fail now');
  await expect(panel(page).getByTestId('chat-notice')).toContainText(
    'the connection broke part way through',
  );
  await expect(panel(page).getByTestId('chat-notice')).toHaveAttribute('data-tone', 'error');
  await waitForAnswer(page);
  // It can be asked again.
  await send(page, 'hello');
  await expect(panel(page).getByTestId('assistant-message').last()).toContainText(
    'I can look at your library',
  );
});

test('shows the conversation again when the chat opens anew', async ({ page }) => {
  await openChat(page);
  await send(page, 'what do I have?');
  await expect(panel(page).getByTestId('title-row')).toHaveCount(3);
  await waitForAnswer(page);

  // Away to a title and back: the chat loads the conversation from the server.
  await panel(page).getByTestId('title-row').first().getByRole('link').click();
  await expect(page).toHaveURL(/\/library\//);
  await page.goBack();
  await expect(panel(page).getByTestId('user-message')).toHaveText('what do I have?');
  await expect(panel(page).getByTestId('title-row')).toHaveCount(3);
  await expect(panel(page).getByTestId('assistant-message').last()).toContainText('You have');

  // The mock forgets on a real reload, as a restarted server would: the chat starts afresh.
  await page.reload();
  await expect(panel(page).getByTestId('chat-empty')).toBeVisible();
  await expect(panel(page).getByTestId('chat-log')).toHaveCount(0);
});

test('starts a new conversation', async ({ page }) => {
  await openChat(page);
  await send(page, 'hello');
  await waitForAnswer(page);
  await panel(page).getByRole('button', { name: 'New conversation' }).click();
  await expect(panel(page).getByTestId('chat-empty')).toBeVisible();
  await expect(panel(page).getByTestId('user-message')).toHaveCount(0);
});

test('fills the box from an example without sending it', async ({ page }) => {
  await openChat(page);
  await panel(page).getByRole('button', { name: 'What do I have in my library?' }).click();
  await expect(box(page)).toHaveValue('What do I have in my library?');
  await expect(panel(page).getByTestId('user-message')).toHaveCount(0);
});

test('opens beside any screen on a desktop', async ({ page }) => {
  test.skip(isPhone(), 'A phone has the chat screen instead');
  await page.goto('/library');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const dock = page.getByTestId('chat-dock');
  await expect(dock).toBeVisible();
  expect((await dock.boundingBox())?.width).toBe(400);
  // The screen is still there beside it.
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();

  await send(page, 'hello');
  await expect(panel(page).getByTestId('assistant-message')).toContainText('I can look');
  await waitForAnswer(page);
  await dock.getByRole('button', { name: 'Close the AI chat' }).click();
  await expect(dock).toBeHidden();
  await expect(page.getByRole('button', { name: 'Ask AI' })).toBeVisible();
});
