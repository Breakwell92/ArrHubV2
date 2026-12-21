import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { libraryImportApi } from './library-import-api';

/** Answers the app's API from the contract's mock server in each test, with fresh data. */
const server = setupServer();
let mock: MockApi | undefined;
let unmount: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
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

const openPage = async () => {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/settings/library-folders');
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

const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

it('finds folders, ticks the matched ones, and adds them', async () => {
  const add = vi.spyOn(libraryImportApi, 'add');
  const wrapper = await openPage();
  await wrapper.get('[data-action="scan"]').trigger('click');
  await waitFor(() => wrapper.find('[data-testid="folders"]').exists());

  const matched = wrapper.get('[data-folder="Night of the Living Dead (1968)"]');
  expect(matched.get('[data-testid="match"]').text()).toBe(
    'Adds as Night of the Living Dead (1968)',
  );
  expect((matched.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true);
  const unmatched = wrapper.get('[data-folder="home videos"]');
  expect(unmatched.get('[data-testid="match"]').text()).toBe('No match found');
  expect((unmatched.get('input[type="checkbox"]').element as HTMLInputElement).disabled).toBe(true);

  await wrapper.get('[data-action="add"]').trigger('click');
  await waitFor(() => wrapper.find('[data-testid="result"]').exists());
  expect(add).toHaveBeenCalledWith({
    mediaType: 'film',
    folders: [
      {
        path: '/srv/media/Movies/Night of the Living Dead (1968)',
        externalIds: { tmdb: '10331' },
      },
    ],
  });
  expect(wrapper.get('[data-testid="result"]').text()).toContain('Added 1 title with 1 file.');
  expect(wrapper.find('[data-folder="Night of the Living Dead (1968)"]').exists()).toBe(false);
});

it('lets a folder without a match take one from a search', async () => {
  const search = vi
    .spyOn(libraryImportApi, 'search')
    .mockResolvedValue([
      { mediaType: 'film', title: 'Family Holidays', year: 1999, externalIds: { tmdb: '42' } },
    ]);
  const wrapper = await openPage();
  await wrapper.get('[data-action="scan"]').trigger('click');
  await waitFor(() => wrapper.find('[data-folder="home videos"]').exists());

  const row = wrapper.get('[data-folder="home videos"]');
  await row.get('[data-action="change"]').trigger('click');
  await wrapper.get('[data-folder="home videos"] form').trigger('submit');
  await flushPromises();
  expect(search).toHaveBeenCalledWith('home videos', 'film');
  await wrapper.get('[data-folder="home videos"] form ul button').trigger('click');
  const picked = wrapper.get('[data-folder="home videos"]');
  expect(picked.get('[data-testid="match"]').text()).toBe('Adds as Family Holidays (1999)');
  expect((picked.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true);
  expect(wrapper.get('[data-action="add"]').text()).toBe('Add 2 selected');
});
