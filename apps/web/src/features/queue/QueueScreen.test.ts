import type { QueueItem, ServerEvent } from '@arrhub/contracts';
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
  vi.spyOn(api.queue, 'list').mockResolvedValue({
    items: [
      queueItem(2, { status: 'stalled', etaSeconds: undefined, error: 'No peers' }),
      queueItem(1, {
        torrentName: 'Show.S01E03.1080p.WEB-DL-GRP',
        seeders: 40,
        pick: { pickedBy: 'ai', reason: 'The only WEB-DL with enough seeders' },
      }),
    ],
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
  if (!element) throw new Error(`no row for download ${String(number)}`);
  return element as HTMLElement;
};
const header = (number: number) => {
  const button = card(number).querySelector<HTMLButtonElement>('button[aria-expanded]');
  if (!button) throw new Error(`no row button for download ${String(number)}`);
  return button;
};
const drawer = (number: number) => {
  const id = header(number).getAttribute('aria-controls') ?? '';
  const element = document.getElementById(id);
  if (!element) throw new Error(`no drawer for download ${String(number)}`);
  return element;
};
const isOpen = (number: number) => header(number).getAttribute('aria-expanded') === 'true';
const testId = (within: Element, id: string) =>
  within.querySelector(`[data-testid="${id}"]`)?.textContent.trim();

const emit = async (event: ServerEvent) => {
  send(event);
  await flushPromises();
};

const toggle = async (number: number) => {
  header(number).click();
  await flushPromises();
};

const dialog = () => document.querySelector('[role="alertdialog"]');

const clickButton = async (within: Element | null, text: string) => {
  const button = [...(within?.querySelectorAll('button') ?? [])].find(
    (element) => element.textContent.trim() === text,
  );
  if (!button) throw new Error(`no button ${text}`);
  button.click();
  await flushPromises();
};

const choose = async (number: number, label: string) => {
  if (!isOpen(number)) await toggle(number);
  await clickButton(drawer(number), label);
};

it('shows each download as a row with its title, episode, time left and speed', async () => {
  await open();
  const row = header(1);
  expect(testId(row, 'title')).toBe('Title 1');
  expect(testId(row, 'episode')).toBe('S01E03');
  expect(testId(row, 'eta')).toBe('5 min left');
  expect(testId(row, 'speed')).toBe('5.0 MB/s');
  expect(row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('25');
  // Downloading is the usual state, so the row doesn't say it.
  expect(row.querySelector('[data-testid="status"]')).toBeNull();
  expect(row.textContent).not.toContain('Show.S01E03');

  expect(testId(header(2), 'status')).toBe('Stalled');
  expect(testId(header(2), 'speed')).toBe('');
  expect(testId(header(2), 'eta')).toBe('');
});

it('marks a download waiting for a slot in qBittorrent as queued', async () => {
  await open();
  await emit({
    type: 'queue_progress',
    items: [queueItem(3, { status: 'queued', progress: 0, downloadedBytes: 0 })],
    removed: [],
  });
  expect(testId(header(3), 'status')).toBe('Queued');
  expect(testId(header(3), 'speed')).toBe('');
  await toggle(3);
  expect(testId(drawer(3), 'state')).toBe('Queued');
});

it('opens a drawer under the row with the rest, one at a time', async () => {
  await open();
  expect(isOpen(1)).toBe(false);
  expect(drawer(1).hidden).toBe(true);

  await toggle(1);
  expect(isOpen(1)).toBe(true);
  const details = drawer(1);
  expect(details.hidden).toBe(false);
  expect(card(1).contains(details)).toBe(true);
  expect(testId(details, 'size')).toContain('500 MB of 2.0 GB');
  expect(testId(details, 'percent')).toBe('25%');
  expect(testId(details, 'state')).toBe('Downloading');
  expect(testId(details, 'release')).toBe('Show.S01E03.1080p.WEB-DL-GRP');
  expect(details.textContent).toContain('WEB-DL 1080p');
  expect(details.textContent).toContain('40');
  expect(testId(details, 'pick-reason')).toBe(
    'Picked by the AI modelThe only WEB-DL with enough seeders',
  );
  expect(details.querySelector('a[href^="/library/"]')?.getAttribute('href')).toBe(
    `/library/${titleId(1)}`,
  );
  expect(details.querySelector('a[href^="/search"]')?.getAttribute('href')).toBe(
    `/search?titleId=${titleId(1)}`,
  );

  await toggle(2);
  expect(isOpen(2)).toBe(true);
  expect(isOpen(1)).toBe(false);
  expect(testId(drawer(2), 'error')).toBe('No peers');
  expect(drawer(2).querySelector('[data-testid="pick-reason"]')).toBeNull();

  await toggle(2);
  expect(isOpen(2)).toBe(false);
});

it('moves with queue_progress events, keeping the open drawer open', async () => {
  await open();
  await toggle(1);
  expect(api.queue.list).toHaveBeenCalledTimes(1);
  await emit({
    type: 'queue_progress',
    items: [
      queueItem(1, {
        torrentName: 'Show.S01E03.1080p.WEB-DL-GRP',
        progress: 0.6,
        downloadedBytes: 1_200_000_000,
        etaSeconds: 30,
      }),
    ],
    removed: [],
  });
  expect(testId(header(1), 'eta')).toBe('30 s left');
  expect(testId(drawer(1), 'percent')).toBe('60%');
  expect(isOpen(1)).toBe(true);

  await emit({ type: 'queue_progress', items: [queueItem(3)], removed: [downloadId(2)] });
  const ids = [...document.querySelectorAll('[data-download]')].map((element) =>
    element.getAttribute('data-download'),
  );
  expect(ids).toEqual([downloadId(3), downloadId(1)]);
  expect(isOpen(1)).toBe(true);
  expect(isOpen(3)).toBe(false);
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
  expect(testId(header(2), 'status')).toBe('Language check failed');
  await toggle(2);
  expect(testId(drawer(2), 'language-check')).toBe('Failed · Audio ja');
  // A small badge in the row, and the signals behind it in the drawer.
  const badge = header(2).querySelector('[data-testid="language-badge"]');
  expect(badge?.getAttribute('data-kind')).toBe('original');
  expect(badge?.getAttribute('data-match')).toBe('no_match');
  expect(badge?.textContent).toContain('Original 95%');
  expect(drawer(2).querySelector('[data-testid="language-why"] [data-decided]')).not.toBeNull();
  expect(header(1).querySelector('[data-testid="language-badge"]')).toBeNull();

  const done = queueItem(1, { status: 'complete', progress: 1, downloadedBytes: 2_000_000_000 });
  await emit({ type: 'queue_progress', items: [done], removed: [] });
  expect(testId(header(1), 'status')).toBe('Waiting to import');
  await toggle(1);
  expect(testId(drawer(1), 'size')).toBe('2.0 GB · 100%');
  expect(testId(drawer(1), 'state')).toBe('Downloaded');
  await emit({
    type: 'import_done',
    result: importResult(done, { status: 'failed', files: [], error: 'Not enough disk space' }),
  });
  expect(testId(header(1), 'status')).toBe('Import failed');
  expect(testId(drawer(1), 'import')).toBe('Import failed');
  expect(testId(drawer(1), 'error')).toBe('Not enough disk space');
});

it('asks before removing and blocklisting, and can be cancelled', async () => {
  const remove = vi.spyOn(api.queue, 'remove').mockResolvedValue(undefined);
  await open();
  await choose(1, 'Remove and blocklist…');
  expect(dialog()?.textContent).toContain('Remove and blocklist?');
  expect(dialog()?.textContent).toContain('never grabbed again');
  await clickButton(dialog(), 'Cancel');
  expect(remove).not.toHaveBeenCalled();
  expect(isOpen(1)).toBe(true);

  await choose(1, 'Remove and blocklist…');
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

  await choose(2, 'Search again…');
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

const failedImport = (): QueueItem => {
  const item = queueItem(3, {
    status: 'seeding',
    progress: 1,
    downloadedBytes: 2_000_000_000,
    error: 'Import failed: /d/a.mkv is not there',
  });
  return {
    ...item,
    importResult: importResult(item, {
      status: 'failed',
      files: [],
      error: '/d/a.mkv is not there',
    }),
  };
};

it('retries a failed import now, and says whether it worked', async () => {
  const failed = failedImport();
  vi.mocked(api.queue.list).mockResolvedValue({ items: [failed], total: 1 });
  let answer: (item: QueueItem) => void = () => undefined;
  const retry = vi
    .spyOn(api.queue, 'retryImport')
    .mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await open();
  await toggle(3);
  await clickButton(drawer(3), 'Retry import');
  expect(retry).toHaveBeenCalledWith({ params: { downloadItemId: downloadId(3) } });
  // One at a time.
  const busy = [...drawer(3).querySelectorAll('button')].find((button) =>
    button.textContent.includes('Importing…'),
  );
  expect(busy?.disabled).toBe(true);

  const again: QueueItem = {
    ...failed,
    error: 'Import failed: still not there',
    importResult: importResult(failed, { status: 'failed', files: [], error: 'still not there' }),
  };
  answer(again);
  await flushPromises();
  expect(testId(drawer(3), 'retry-result')).toBe('Still failing: still not there');
  expect(drawer(3).querySelector('[role="status"]')).not.toBeNull();
  expect(testId(drawer(3), 'error')).toBe('Import failed: still not there');

  await clickButton(drawer(3), 'Retry import');
  const imported: QueueItem = { ...again, status: 'imported', importResult: importResult(failed) };
  delete imported.error;
  answer(imported);
  await flushPromises();
  expect(testId(drawer(3), 'retry-result')).toBe('Imported.');
  expect(testId(header(3), 'status')).toBe('Imported');
  expect(drawer(3).textContent).not.toContain('Retry import');
  expect(retry).toHaveBeenCalledTimes(2);
});

it('offers a retry only for a failed import, and says why one did not run', async () => {
  vi.mocked(api.queue.list).mockResolvedValue({ items: [queueItem(1), failedImport()], total: 2 });
  vi.spyOn(api.queue, 'retryImport').mockRejectedValue(new TypeError('offline'));
  await open();
  await toggle(1);
  expect(drawer(1).textContent).not.toContain('Retry import');
  await toggle(3);
  await clickButton(drawer(3), 'Retry import');
  expect(testId(drawer(3), 'retry-result')).toContain("The server didn't answer");
  // It can be tried again.
  expect(drawer(3).textContent).toContain('Retry import');
});

it('drops what a retry said once a later import ends', async () => {
  const failed = failedImport();
  vi.mocked(api.queue.list).mockResolvedValue({ items: [failed], total: 1 });
  vi.spyOn(api.queue, 'retryImport').mockResolvedValue(failed);
  await open();
  await toggle(3);
  await clickButton(drawer(3), 'Retry import');
  expect(testId(drawer(3), 'retry-result')).toBe('Still failing: /d/a.mkv is not there');
  // The hourly retry imports it.
  await emit({ type: 'import_done', result: importResult(failed) });
  expect(drawer(3).querySelector('[data-testid="retry-result"]')).toBeNull();
  expect(testId(header(3), 'status')).toBe('Imported');
});
