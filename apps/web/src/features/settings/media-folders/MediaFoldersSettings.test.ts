import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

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
});

/** Opens a path in the whole app. */
const openApp = async (path: string) => {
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
  return { wrapper, router };
};

/** Waits until `check` gives something, for answers that take a few turns. */
const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

it('adds a folder and a mapping, checking the paths first', async () => {
  const update = vi.spyOn(api.settings, 'update');
  const { wrapper } = await openApp('/settings/media-folders');
  await waitFor(() => wrapper.find('[data-folder]').exists());
  expect(wrapper.findAll('[data-folder]')).toHaveLength(5);
  expect(wrapper.findAll('[data-mapping]')).toHaveLength(1);

  const add = wrapper.findAll('button').find((button) => button.text() === 'Add a film folder');
  await add?.trigger('click');
  await wrapper.get('[aria-label="Films folder 2"]').setValue('films-4k');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.text()).toContain('Give the whole path');
  expect(update).not.toHaveBeenCalled();

  await wrapper.get('[aria-label="Films folder 2"]').setValue('/media/films-4k');
  await wrapper.get('[aria-label="Make /media/films-4k the default"]').trigger('click');
  await wrapper.get('form').trigger('submit');
  await waitFor(() => update.mock.calls.length > 0);
  expect(
    update.mock.calls[0]?.[0]?.body?.mediaFolders?.filter(({ mediaType }) => mediaType === 'film'),
  ).toEqual([
    { mediaType: 'film', path: '/media/films-4k' },
    { mediaType: 'film', path: '/media/films' },
  ]);
  await waitFor(() => wrapper.text().includes('Saved.'));
});

it('removes a mapping', async () => {
  const update = vi.spyOn(api.settings, 'update');
  const { wrapper } = await openApp('/settings/media-folders');
  await waitFor(() => wrapper.find('[data-mapping]').exists());
  await wrapper.get('[data-mapping] button').trigger('click');
  expect(wrapper.text()).toContain('None. qBittorrent and ArrHub see the same paths.');
  await wrapper.get('form').trigger('submit');
  await waitFor(() => update.mock.calls.length > 0);
  expect(update.mock.calls[0]?.[0]?.body?.pathMappings).toEqual([]);
});

it('lists music and games folders, and adds to them', async () => {
  const update = vi.spyOn(api.settings, 'update');
  const { wrapper } = await openApp('/settings/media-folders');
  await waitFor(() => wrapper.find('[data-folder]').exists());
  expect(wrapper.get('#folders-music').text()).toBe('Music');
  expect(wrapper.get('#folders-game').text()).toBe('Games');
  expect(wrapper.get<HTMLInputElement>('[aria-label="Music folder 1"]').element.value).toBe(
    '/media/music',
  );
  expect(wrapper.get<HTMLInputElement>('[aria-label="Games folder 1"]').element.value).toBe(
    '/media/games',
  );

  const button = (label: string) => wrapper.findAll('button').find((item) => item.text() === label);
  await button('Add a music folder')?.trigger('click');
  await wrapper.get('[aria-label="Music folder 2"]').setValue('/media/music-lossless');
  await button('Add a games folder')?.trigger('click');
  await wrapper.get('[aria-label="Games folder 2"]').setValue('/media/games-retro');
  await wrapper.get('form').trigger('submit');
  await waitFor(() => update.mock.calls.length > 0);
  const saved = update.mock.calls[0]?.[0]?.body?.mediaFolders ?? [];
  expect(saved.filter(({ mediaType }) => mediaType === 'music')).toEqual([
    { mediaType: 'music', path: '/media/music' },
    { mediaType: 'music', path: '/media/music-lossless' },
  ]);
  expect(saved.filter(({ mediaType }) => mediaType === 'game')).toEqual([
    { mediaType: 'game', path: '/media/games' },
    { mediaType: 'game', path: '/media/games-retro' },
  ]);
});
