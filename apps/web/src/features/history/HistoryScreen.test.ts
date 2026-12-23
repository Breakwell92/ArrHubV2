import type { ServerEvent } from '@arrhub/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import {
  downloadId,
  grabSummary,
  historyEntry,
  releaseId,
  titleId,
} from '@/features/queue/fixtures';
import { createAppRouter } from '@/router';

let send: (event: ServerEvent) => void;
let unmount: () => void;

const entries = [
  historyEntry(1, 'grabbed', 'Release.1.1080p-GRP'),
  historyEntry(2, 'import_failed', 'Not enough disk space'),
  historyEntry(3, 'blocklisted', 'Wrong language'),
];

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return () => undefined;
  });
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(api.library, 'list').mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(api.history, 'list').mockResolvedValue({ items: entries, total: entries.length });
});
afterEach(() => {
  unmount();
  document.body.innerHTML = '';
});

const open = async (path = '/queue/history') => {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  const wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  return router;
};

const entry = (number: number) => {
  const element = document.querySelector(`[data-history="${entries[number - 1]?.id ?? ''}"]`);
  if (!element) throw new Error(`no entry ${String(number)}`);
  return element as HTMLElement;
};

const lastQuery = () => vi.mocked(api.history.list).mock.lastCall?.[0]?.query;

const chip = (label: string) => {
  const button = [...document.querySelectorAll('[data-slot="toggle-group-item"]')].find(
    (element) => element.textContent.trim() === label,
  );
  if (!button) throw new Error(`no filter ${label}`);
  return button as HTMLElement;
};

it('shows the name and what happened, without the text behind it', async () => {
  await open();
  expect(api.history.list).toHaveBeenCalledWith(
    expect.objectContaining({ query: { page: 1, pageSize: 50 } }),
  );
  expect(entry(1).textContent).toContain('Grabbed');
  expect(entry(1).textContent).toContain('Title 1');
  expect(entry(1).textContent).not.toContain('Release.1.1080p-GRP');
  expect(entry(2).textContent).toContain('Import failed');
  expect(entry(2).textContent).not.toContain('Not enough disk space');
  expect(entry(3).textContent).toContain('Blocklisted');
  expect(entry(1).querySelector('a')?.getAttribute('href')).toBe(`/library/${titleId(1)}`);
  // Only after something went wrong is searching again the next step.
  expect(entry(1).querySelector('a[href^="/search"]')).toBeNull();
  expect(entry(2).querySelector('a[href^="/search"]')?.getAttribute('href')).toBe(
    `/search?titleId=${titleId(2)}`,
  );
});

it('puts everything that happened to one release on one card', async () => {
  const release = { titleId: titleId(1), titleName: 'Title 1', releaseId: releaseId(1) };
  vi.spyOn(api.history, 'list').mockResolvedValue({
    items: [
      { ...historyEntry(1, 'imported', 'Imported 1 file'), ...release },
      { ...historyEntry(2, 'language_check_passed', 'Audio en'), ...release },
    ],
    total: 2,
  });
  await open();
  const cards = document.querySelectorAll('[data-history]');
  expect(cards).toHaveLength(1);
  const steps = [...(cards[0]?.querySelectorAll('li') ?? [])].map((step) =>
    step.textContent.trim(),
  );
  expect(steps).toEqual(['Language check passed', 'Imported']);
});

it('filters by what happened, and keeps the filter in the address', async () => {
  const router = await open();
  chip('Failed').click();
  await flushPromises();
  expect(router.currentRoute.value.query).toEqual({ type: 'failed' });
  expect(api.history.list).toHaveBeenLastCalledWith(
    expect.objectContaining({
      query: {
        page: 1,
        pageSize: 50,
        type: ['grab_failed', 'download_failed', 'import_failed', 'language_check_failed'],
      },
    }),
  );
  chip('Blocklisted').click();
  await flushPromises();
  expect(lastQuery()?.type).toEqual(['blocklisted']);
  chip('All').click();
  await flushPromises();
  expect(router.currentRoute.value.query).toEqual({});
});

it('opens with the filter from the address', async () => {
  await open('/queue/history?type=imported');
  expect(lastQuery()?.type).toEqual(['imported', 'language_check_passed']);
  expect(chip('Imported').getAttribute('data-state')).toBe('on');
});

it('says when a filter matches nothing', async () => {
  vi.spyOn(api.history, 'list').mockResolvedValue({ items: [], total: 0 });
  await open('/queue/history?type=grabbed');
  expect(document.body.textContent).toContain('Nothing grabbed');
});

it('loads again when something new happens', async () => {
  await open();
  expect(api.history.list).toHaveBeenCalledTimes(1);
  send({ type: 'grab', grab: grabSummary() });
  await flushPromises();
  expect(api.history.list).toHaveBeenCalledTimes(2);
  // A download leaving the queue may have been blocklisted.
  send({ type: 'queue_progress', items: [], removed: [downloadId(1)] });
  await flushPromises();
  expect(api.history.list).toHaveBeenCalledTimes(3);
  send({ type: 'queue_progress', items: [], removed: [] });
  await flushPromises();
  expect(api.history.list).toHaveBeenCalledTimes(3);
});
