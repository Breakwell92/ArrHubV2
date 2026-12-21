import type { LibraryTitleDetail } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/api';
import { useLibraryStore } from './library-store';
import RemoveTitleDialog from './RemoveTitleDialog.vue';

const server = setupServer();
let mock: MockApi | undefined;
let unmount: (() => void) | undefined;

beforeEach(() => {
  vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
  mock = createMockApi({ tickMs: 0 });
  server.listen({ onUnhandledFrame: 'error' });
  server.resetHandlers(...mock.handlers);
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  mock?.stop();
  server.close();
  vi.restoreAllMocks();
});

/** A title from the mock with files on disk. */
const titleWithFiles = async (): Promise<LibraryTitleDetail> => {
  const { items } = await api.library.list({ query: { search: 'Severance' } });
  const found = items.find((title) => title.title === 'Severance');
  if (!found) throw new Error('Severance is not in the mock');
  const detail = await api.library.get({ params: { titleId: found.id } });
  expect(detail.files.length).toBeGreaterThan(0);
  return detail;
};

const openDialog = async (title: LibraryTitleDetail) => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const wrapper = mount(RemoveTitleDialog, {
    props: {
      title,
      open: true,
      'onUpdate:open': (open: boolean) => wrapper.setProps({ open }),
    },
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  return wrapper;
};

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const button = (name: string) => {
  const found = [...(dialog()?.querySelectorAll('button') ?? [])].find(
    (candidate) => candidate.textContent.trim() === name,
  );
  if (!found) throw new Error(`No ${name} button`);
  return found;
};
const checkbox = () => {
  const found = dialog()?.querySelector<HTMLInputElement>('[data-testid="delete-files"]');
  if (!found) throw new Error('No checkbox');
  return found;
};

it('names the title, and keeps its files unless the box is ticked', async () => {
  const title = await titleWithFiles();
  const remove = vi.spyOn(api.library, 'remove');
  const wrapper = await openDialog(title);

  expect(dialog()?.textContent).toContain(`Remove ${title.title}?`);
  expect(dialog()?.textContent).toContain('Also delete its files from disk');
  expect(dialog()?.textContent).toMatch(/\d+ files?, [\d.]+ [KMGT]?B/);
  expect(checkbox().checked).toBe(false);
  expect(dialog()?.textContent).not.toContain("can't be undone");

  button('Remove from library').click();
  await flushPromises();

  expect(remove).toHaveBeenCalledWith({
    params: { titleId: title.id },
    query: { deleteFiles: false },
  });
  expect(wrapper.emitted('removed')).toHaveLength(1);
  expect(wrapper.props('open')).toBe(false);
  expect(useLibraryStore().takeNotice()).toBe('Removed Severance from the library');
});

it('deletes the files too when the box is ticked, and says it cannot be undone', async () => {
  const title = await titleWithFiles();
  const remove = vi.spyOn(api.library, 'remove');
  const wrapper = await openDialog(title);

  checkbox().click();
  await flushPromises();
  expect(dialog()?.textContent).toContain("can't be undone");
  expect(() => button('Remove from library')).toThrow();

  button('Remove and delete files').click();
  await flushPromises();

  expect(remove).toHaveBeenCalledWith({
    params: { titleId: title.id },
    query: { deleteFiles: true },
  });
  expect(wrapper.emitted('removed')).toHaveLength(1);
  expect(useLibraryStore().takeNotice()).toBe('Removed Severance and deleted its files');
});

it('stays open with the reason when the removal fails', async () => {
  const title = await titleWithFiles();
  vi.spyOn(api.library, 'remove').mockRejectedValue(
    new ApiError({ status: 500, title: 'The disk is read-only', type: 'about:blank' }),
  );
  const wrapper = await openDialog(title);

  checkbox().click();
  await flushPromises();
  button('Remove and delete files').click();
  await flushPromises();

  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain('The disk is read-only');
  expect(wrapper.emitted('removed')).toBeUndefined();
  expect(wrapper.props('open')).toBe(true);
  expect(button('Remove and delete files').disabled).toBe(false);
});

it('says so when the server cannot be reached', async () => {
  const title = await titleWithFiles();
  vi.spyOn(api.library, 'remove').mockRejectedValue(new TypeError('Failed to fetch'));
  await openDialog(title);

  button('Remove from library').click();
  await flushPromises();

  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("didn't answer");
});

it('leaves out the checkbox when nothing is on disk', async () => {
  const title = await titleWithFiles();
  await openDialog({ ...title, files: [] });
  expect(dialog()?.querySelector('[data-testid="delete-files"]')).toBeNull();
  expect(dialog()?.textContent).not.toContain('Also delete');
});
