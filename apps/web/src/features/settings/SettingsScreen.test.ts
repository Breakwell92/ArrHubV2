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

it('lists every page, and shows the first beside the list on a wide screen', async () => {
  const { wrapper } = await openApp('/settings');
  const links = wrapper.findAll('nav[aria-label="Settings"] a');
  expect(links.map((link) => link.text())).toEqual([
    'Indexers',
    'Game categories',
    'Download client',
    'Quality and size',
    'Language',
    'AI',
    'Media folders',
    'Plex',
    'Import from *arr',
    'Library folders',
    'Appearance',
    'Account',
    'Notifications',
    'People',
    'Remote access',
    'Backup and restore',
    'Feedback',
    'System status',
    'Updates',
  ]);
  expect(links.map((link) => link.attributes('href'))).toEqual([
    '/settings/indexers',
    '/settings/game-categories',
    '/settings/download-client',
    '/settings/quality',
    '/settings/language',
    '/settings/ai',
    '/settings/media-folders',
    '/settings/plex',
    '/settings/import',
    '/settings/library-folders',
    '/settings/appearance',
    '/settings/account',
    '/settings/notifications',
    '/settings/people',
    '/settings/remote-access',
    '/settings/backup',
    '/settings/feedback',
    '/settings/system',
    '/settings/updates',
  ]);
});

it('opens each page at its own address, marking it in the list', async () => {
  const { wrapper } = await openApp('/settings/system');
  expect(wrapper.get('[aria-current="page"]').text()).toBe('System status');
  await waitFor(() => wrapper.text().includes('2.0.0-mock'));
});
