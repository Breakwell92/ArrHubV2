import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { api } from '@/api';
import { useTestApp, waitFor } from '../../../mock/test-app';
import { forgetTitleNames } from './title-names';

const { server, open } = useTestApp();

/** The bodies sent to POST /api/chat, to check that only typed words go up. */
let sent: unknown[] = [];
beforeEach(() => {
  forgetTitleNames();
  sent = [];
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname === '/api/chat') {
      void request
        .clone()
        .json()
        .then((body: unknown) => sent.push(body));
    }
  });
});
afterEach(() => {
  server.events.removeAllListeners();
});

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

const type = async (text: string) => {
  const box = $('#chat-message') as HTMLTextAreaElement;
  box.value = text;
  box.dispatchEvent(new Event('input'));
  await flushPromises();
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  await flushPromises();
};

const answered = () =>
  waitFor(() => $$('[data-testid="chat-send"]').length === 1 && !$('[data-testid="chat-stop"]'));

it('shows examples, which fill the box without sending', async () => {
  await open('/chat');
  expect($('[data-testid="chat-empty"]')).not.toBeNull();
  $$('[data-testid="chat-example"]')[0]?.click();
  await flushPromises();
  expect(($('#chat-message') as HTMLTextAreaElement).value).toBe('What do I have in my library?');
  expect(sent).toEqual([]);
});

it('streams an answer and shows library titles by name, sending only the typed words', async () => {
  await open('/chat');
  await type('what do I have?');
  expect($('[data-testid="chat-stop"]')).not.toBeNull();
  await answered();

  expect($('[data-testid="user-message"]')?.textContent.trim()).toBe('what do I have?');
  const rows = await waitFor(() => {
    const found = $$('[data-testid="title-row"]');
    const named = found.every((row) => row.querySelector('[data-testid="title-name"]'));
    return found.length === 3 && named ? found : undefined;
  });
  // The result has only ids. The names come from the library, for the card alone.
  for (const row of rows) {
    const title = await api.library.get({ params: { titleId: row.dataset['titleId'] ?? '' } });
    expect(row.querySelector('[data-testid="title-name"]')?.textContent.trim()).toBe(title.title);
  }
  expect($$('[data-testid="assistant-message"]').at(-1)?.textContent).toContain('You have');

  // The names on screen never go up: the next message is only what was typed.
  await type('thanks');
  await answered();
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual({ message: 'what do I have?' });
  expect(sent[1]).toEqual({ message: 'thanks', conversationId: expect.any(String) as string });
});

it('asks before a grab, and grabs only after Yes', async () => {
  await open('/chat');
  await type('grab the first film');
  const card = await waitFor(() => $('[data-testid="confirm-card"]'));
  expect(card.dataset['outcome']).toBe('waiting');
  expect($('[data-testid="confirm-countdown"]')?.textContent).toMatch(/^\s*[12]:\d\d\s*$/);
  expect($('[data-testid="release-name"]')?.textContent).toContain('Example.Film.2024');
  expect($('[data-testid="language-badge"]')?.dataset['match']).toBe('match');

  $('[data-testid="confirm-yes"]')?.click();
  await answered();
  expect($('[data-testid="confirm-card"]')?.dataset['outcome']).toBe('accepted');
  expect($('[data-testid="grabbed"]')).not.toBeNull();
});

it('loads the conversation again when the page opens anew, with its waiting confirmation', async () => {
  const first = await open('/chat');
  await type('download it');
  await waitFor(() => $('[data-testid="confirm-card"]'));
  first.wrapper.unmount();

  // A new page: a new store, the same device and server.
  await open('/chat');
  await waitFor(() => $('[data-testid="confirm-card"]'));
  expect($('[data-testid="user-message"]')?.textContent.trim()).toBe('download it');
  $('[data-testid="confirm-no"]')?.click();
  await waitFor(() => $('[data-testid="confirm-card"]')?.dataset['outcome'] === 'declined');
  await waitFor(() =>
    $$('[data-testid="tool-text"]').some((text) => text.textContent.includes('did not confirm')),
  );
});

it('says when no AI is set up', async () => {
  await api.ai.updateSettings({ body: { local: null } });
  await open('/chat');
  await waitFor(() => $('[data-testid="chat-unavailable"]'));
  expect($('[data-testid="chat-unavailable"]')?.textContent).toContain('No AI is set up');
  expect(($('#chat-message') as HTMLTextAreaElement).disabled).toBe(true);
});

it('says when the AI breaks off', async () => {
  await open('/chat');
  await type('fail please');
  await answered();
  const notice = await waitFor(() => $('[data-testid="chat-notice"][data-tone="error"]'));
  expect(notice.textContent).toContain('the connection broke part way through');
});

it('starts a new conversation', async () => {
  await open('/chat');
  await type('hello');
  await answered();
  $('[data-testid="chat-new"]')?.click();
  await flushPromises();
  expect($('[data-testid="chat-empty"]')).not.toBeNull();
  expect(localStorage.getItem('arrhub.chat-conversation')).toBeNull();
});
