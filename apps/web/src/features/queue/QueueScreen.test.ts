import type { ServerEvent } from '@arrhub/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { downloadId, importResult, queueItem, releaseId, titleId, verdict } from './fixtures';

let send: (event: ServerEvent) => void;
let unmount: () => void;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return () => undefined;
  });
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(api.library, 'list').mockResolvedValue({
    items: [{ id: titleId(1), posterUrl: '/api/images/one' } as never],
    total: 1,
  });
  vi.spyOn(api.queue, 'list').mockResolvedValue({
    items: [queueItem(2, { status: 'stalled', etaSeconds: undefined }), queueItem(1)],
    total: 2,
  });
});
afterEach(() => {
  unmount();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const open = async () => {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/queue');
  const wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  return wrapper;
};

const card = (number: number) => {
  const element = document.querySelector(`[data-download="${downloadId(number)}"]`);
  if (!element) throw new Error(`no card for download ${String(number)}`);
  return element as HTMLElement;
};

const emit = async (event: ServerEvent) => {
  send(event);
  await flushPromises();
};

const dialog = () => document.querySelector('[role="alertdialog"]');

const choose = async (number: number, label: string) => {
  const trigger = card(number).querySelector<HTMLButtonElement>('button[aria-label^="Actions"]');
  trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flushPromises();
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) =>
    element.textContent.trim().startsWith(label),
  );
  if (!item) throw new Error(`no menu item ${label}`);
  (item as HTMLElement).click();
  await flushPromises();
};

const clickButton = async (within: Element | null, text: string) => {
  const button = [...(within?.querySelectorAll('button') ?? [])].find(
    (element) => element.textContent.trim() === text,
  );
  if (!button) throw new Error(`no button ${text}`);
  button.click();
  await flushPromises();
};

it('shows each download with its state, progress, speed and time left', async () => {
  await open();
  const downloading = card(1);
  expect(downloading.textContent).toContain('Title 1');
  expect(downloading.textContent).toContain('Release.1.1080p-GRP');
  expect(downloading.textContent).toContain('Downloading');
  expect(downloading.textContent).toContain('25%');
  expect(downloading.textContent).toContain('500 MB of 2.0 GB');
  expect(downloading.textContent).toContain('5.0 MB/s · 5 min left');
  expect(downloading.querySelector('a')?.getAttribute('href')).toBe(`/library/${titleId(1)}`);
  expect(downloading.querySelector('img')?.getAttribute('src')).toBe('/api/images/one');
  expect(downloading.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
    '25',
  );
  expect(card(2).textContent).toContain('Stalled');
  expect(card(2).textContent).not.toContain('MB/s');
});

it('moves with queue_progress events, without fetching again', async () => {
  await open();
  expect(api.queue.list).toHaveBeenCalledTimes(1);
  await emit({
    type: 'queue_progress',
    items: [queueItem(1, { progress: 0.6, downloadedBytes: 1_200_000_000, etaSeconds: 30 })],
    removed: [],
  });
  expect(card(1).textContent).toContain('60%');
  expect(card(1).textContent).toContain('30 s left');

  await emit({ type: 'queue_progress', items: [queueItem(3)], removed: [downloadId(2)] });
  const ids = [...document.querySelectorAll('[data-download]')].map((element) =>
    element.getAttribute('data-download'),
  );
  expect(ids).toEqual([downloadId(3), downloadId(1)]);
  expect(api.queue.list).toHaveBeenCalledTimes(1);
});

it('shows the import and the language check once they ran', async () => {
  await open();
  await emit({
    type: 'language_check',
    titleId: titleId(2),
    releaseId: releaseId(2),
    passed: false,
    verdict: verdict(['ja']),
  });
  expect(card(2).textContent).toContain('Language check failed');
  expect(card(2).textContent).toContain('Audio ja');

  const done = queueItem(1, { status: 'complete', progress: 1, downloadedBytes: 2_000_000_000 });
  await emit({ type: 'queue_progress', items: [done], removed: [] });
  expect(card(1).textContent).toContain('Waiting to import');
  expect(card(1).textContent).toContain('2.0 GB');
  await emit({
    type: 'import_done',
    result: importResult(done, { status: 'failed', files: [], error: 'Not enough disk space' }),
  });
  expect(card(1).textContent).toContain('Import failed');
  expect(card(1).textContent).toContain('Not enough disk space');
});

it('asks before removing and blocklisting, and can be cancelled', async () => {
  const remove = vi.spyOn(api.queue, 'remove').mockResolvedValue(undefined);
  await open();
  await choose(1, 'Remove and blocklist');
  expect(dialog()?.textContent).toContain('Remove and blocklist?');
  expect(dialog()?.textContent).toContain('never grabbed again');
  await clickButton(dialog(), 'Cancel');
  expect(remove).not.toHaveBeenCalled();

  await choose(1, 'Remove and blocklist');
  await clickButton(dialog(), 'Remove and blocklist');
  expect(remove).toHaveBeenCalledWith({
    params: { downloadItemId: downloadId(1) },
    query: { blocklist: true, searchAgain: false },
  });
  expect(document.querySelector(`[data-download="${downloadId(1)}"]`)).toBeNull();
  expect(document.body.textContent).toContain('Removed and blocklisted Title 1');
});

it('removes alone, or blocklists and searches again', async () => {
  const remove = vi.spyOn(api.queue, 'remove').mockResolvedValue(undefined);
  await open();
  await choose(1, 'Remove…');
  expect(dialog()?.textContent).toContain('It can be grabbed again later');
  await clickButton(dialog(), 'Remove');
  expect(remove).toHaveBeenLastCalledWith(
    expect.objectContaining({ query: { blocklist: false, searchAgain: false } }),
  );

  await choose(2, 'Search again');
  expect(dialog()?.textContent).toContain('searches for another release');
  await clickButton(dialog(), 'Search again');
  expect(remove).toHaveBeenLastCalledWith(
    expect.objectContaining({ query: { blocklist: true, searchAgain: true } }),
  );
  expect(document.body.textContent).toContain('Nothing is downloading');
});

it('keeps the dialog open with the reason when removing fails', async () => {
  vi.spyOn(api.queue, 'remove').mockRejectedValue(new TypeError('offline'));
  await open();
  await choose(1, 'Remove…');
  await clickButton(dialog(), 'Remove');
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("didn't answer");
  expect(card(1)).toBeTruthy();
});

it('links to a search of its own for the title', async () => {
  await open();
  const trigger = card(1).querySelector<HTMLButtonElement>('button[aria-label^="Actions"]');
  trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flushPromises();
  const link = [...document.querySelectorAll('[role="menuitem"]')].find((element) =>
    element.textContent.includes('Pick a release yourself'),
  );
  expect(link?.getAttribute('href')).toBe(`/search?titleId=${titleId(1)}`);
});
