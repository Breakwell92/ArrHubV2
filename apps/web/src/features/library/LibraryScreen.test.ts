import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

/** Answers the app's API from the contract's mock server for each test, with fresh data. */
const useMockServer = () => {
  const server = setupServer();
  const current: { mock?: MockApi } = {};
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
    current.mock = createMockApi({ tickMs: 0 });
    server.listen({ onUnhandledFrame: 'error' });
    server.resetHandlers(...current.mock.handlers);
  });
  afterEach(() => {
    current.mock?.stop();
    server.close();
  });
  return server;
};

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

/** Opens a path in the whole app, as on a phone unless `wide`. */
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

/** Waits until something is there, for answers that take a few turns. */
const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

useMockServer();

const titlesIn = (wrapper: Awaited<ReturnType<typeof openApp>>['wrapper']) =>
  wrapper.findAll('[aria-label="Titles"] li').map((item) => item.text());

it('shows every film, series and anime as posters', async () => {
  const { wrapper } = await openApp('/library');
  await waitFor(() => titlesIn(wrapper).length > 0);
  const titles = titlesIn(wrapper);
  expect(titles.some((text) => text.includes('Severance'))).toBe(true);
  expect(titles.some((text) => text.includes('Dune: Part Two'))).toBe(true);
  expect(wrapper.text()).toMatch(/\d+ titles/);
});

it('filters by media type and status through the address', async () => {
  const { wrapper, router } = await openApp('/library');
  await waitFor(() => titlesIn(wrapper).length > 0);
  const all = titlesIn(wrapper).length;

  await wrapper.get('[role="group"][aria-label="Media type"] [value="anime"]').trigger('click');
  await waitFor(() => router.currentRoute.value.query['type'] === 'anime');
  await waitFor(() => titlesIn(wrapper).length < all);
  expect(titlesIn(wrapper).every((text) => text.includes('Anime'))).toBe(true);

  await wrapper.get('[role="group"][aria-label="Status"] [value="downloaded"]').trigger('click');
  await waitFor(() => router.currentRoute.value.query['status'] === 'downloaded');
  await waitFor(() => titlesIn(wrapper).every((text) => text.includes('Downloaded')));
});

it('has a dropdown for each filter on phones, showing the choice from the address', async () => {
  const { wrapper } = await openApp('/library?type=series&status=downloaded');
  const dropdown = (label: string) => wrapper.get(`[role="combobox"][aria-label="${label}"]`);
  expect(dropdown('Media type').text()).toBe('Series');
  expect(dropdown('Status').text()).toBe('Downloaded');
  // Pills from md up, the dropdowns below it.
  expect(dropdown('Media type').classes()).toContain('md:hidden');
  expect(wrapper.get('[role="group"][aria-label="Status"]').classes()).toContain('hidden');
});

it('searches, and says when nothing matches', async () => {
  const { wrapper, router } = await openApp('/library?q=zzzz');
  await waitFor(() => wrapper.text().includes('Nothing matches'));
  const clear = wrapper.findAll('button').find((button) => button.text() === 'Clear filters');
  await clear?.trigger('click');
  await waitFor(() => router.currentRoute.value.query['q'] === undefined);
  await waitFor(() => titlesIn(wrapper).length > 0);
});

it('sorts as chosen, and switches to a list', async () => {
  const { wrapper } = await openApp('/library?sort=-title');
  await waitFor(() => titlesIn(wrapper).length > 1);
  const titles = titlesIn(wrapper);
  const position = (name: string) => titles.findIndex((text) => text.includes(name));
  expect(position('The Wild Robot')).toBeLessThan(position('Andor'));

  await wrapper.get('[aria-label="List"]').trigger('click');
  await waitFor(() => wrapper.find('ul.flex-col[aria-label="Titles"]').exists());
  expect(localStorage.getItem('library-view')).toBe('list');
});
