import type { ServerEvent } from '@arrhub/contracts';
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

type Wrapper = Awaited<ReturnType<typeof openApp>>['wrapper'];

const titlesIn = (wrapper: Wrapper) =>
  wrapper.findAll('[aria-label="Titles"] li').map((item) => item.text());
const listed = (wrapper: Wrapper) => waitFor(() => titlesIn(wrapper).length > 0);

/** Opens the sort or the filter menu and picks something from it. */
const pick = async (wrapper: Wrapper, menu: 'Sort' | 'Filter by status', choice: string) => {
  await wrapper.get(`button[aria-label^="${menu}:"]`).trigger('keydown', { key: 'Enter' });
  const item = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (option) => option.textContent.trim() === choice,
    ),
  );
  item.click();
  await flushPromises();
};
const optionsOf = async (wrapper: Wrapper, menu: 'Sort' | 'Filter by status') => {
  await wrapper.get(`button[aria-label^="${menu}:"]`).trigger('keydown', { key: 'Enter' });
  const group = await waitFor(() => document.querySelector('[role="menu"] [role="group"]'));
  return [...group.querySelectorAll('[role="menuitemradio"]')].map((option) =>
    option.textContent.trim(),
  );
};

it('keeps films and TV shows apart, with each anime where it belongs', async () => {
  const films = await openApp('/films');
  await listed(films.wrapper);
  expect(films.wrapper.get('h1').text()).toBe('Films');
  expect(titlesIn(films.wrapper).map((text) => text.replace(/, .*/, ''))).toEqual([
    'A Film Out Next Week',
    'Dune: Part Two',
    'Flow',
    // An anime film.
    'Look Back',
    'The Wild Robot',
  ]);
  expect(films.wrapper.get('[role="searchbox"]').attributes('placeholder')).toBe('Filter 5 films…');
  unmount?.();

  const { wrapper } = await openApp('/tv');
  await listed(wrapper);
  expect(wrapper.get('h1').text()).toBe('TV shows');
  const shows = titlesIn(wrapper).join('\n');
  expect(shows).toContain('Severance');
  expect(shows).toContain('Dandadan');
  expect(shows).not.toContain('Look Back');
  expect(wrapper.get('[role="searchbox"]').attributes('placeholder')).toBe('Filter 5 shows…');
});

it('shows the other section when moving between them', async () => {
  const { wrapper, router } = await openApp('/films');
  await listed(wrapper);
  await router.push('/tv');
  await waitFor(() => titlesIn(wrapper).some((text) => text.includes('Andor')));
  expect(wrapper.get('[aria-current="page"]').text()).toContain('TV shows');
  expect(titlesIn(wrapper).some((text) => text.includes('Flow'))).toBe(false);
});

it.each([
  ['/library', '/films'],
  ['/library?type=film', '/films'],
  ['/library?type=series&status=wanted', '/tv'],
  ['/library?type=anime', '/tv'],
  ['/library?q=dune', '/films?q=dune'],
  ['/', '/films'],
])('leads the old address %s to %s', async (from, to) => {
  const router = createAppRouter(createMemoryHistory());
  await router.push(from);
  expect(router.currentRoute.value.fullPath).toBe(to);
});

it("offers v1's sorts and filters, and Missing only for TV shows", async () => {
  const { wrapper } = await openApp('/films');
  expect(await optionsOf(wrapper, 'Sort')).toEqual(['Title', 'Recently added', 'Year']);
  unmount?.();
  const v1 = ['All', 'Downloading', 'Downloaded', 'Wanted', 'Unmonitored'];
  const films = await openApp('/films');
  expect(await optionsOf(films.wrapper, 'Filter by status')).toEqual(v1);
  unmount?.();
  const tv = await openApp('/tv');
  expect(await optionsOf(tv.wrapper, 'Filter by status')).toEqual([...v1, 'Missing']);
});

it('says how each title stands, and filters by the same words', async () => {
  const { wrapper } = await openApp('/films');
  await listed(wrapper);
  const all = titlesIn(wrapper);
  for (const state of ['Downloading', 'Downloaded', 'Wanted', 'Unmonitored']) {
    const expected = all.filter((text) => text.endsWith(`, ${state}`));
    await pick(wrapper, 'Filter by status', state);
    const button = wrapper.get('button[aria-label^="Filter by status:"]');
    expect(button.attributes('aria-label')).toBe(`Filter by status: ${state}`);
    expect(button.classes()).toContain('text-brand');
    await waitFor(() => titlesIn(wrapper).join() === expected.join());
  }
  // The box still counts every film.
  expect(wrapper.get('[role="searchbox"]').attributes('placeholder')).toBe('Filter 5 films…');
  expect(wrapper.get('[data-testid="count"]').text()).toBe('1 of 5 films');
});

it('remembers the sort and filter of each section on its own', async () => {
  const first = await openApp('/films');
  await listed(first.wrapper);
  await pick(first.wrapper, 'Sort', 'Year');
  await pick(first.wrapper, 'Filter by status', 'Wanted');
  unmount?.();

  const list = vi.spyOn(api.library, 'list');
  const tv = await openApp('/tv');
  await listed(tv.wrapper);
  expect(tv.wrapper.get('button[aria-label^="Sort:"]').attributes('aria-label')).toBe(
    'Sort: Title',
  );
  expect(list.mock.calls[0]?.[0]?.query).toMatchObject({ section: 'tv', sort: 'title' });
  expect(list.mock.calls[0]?.[0]?.query).not.toHaveProperty('status');
  unmount?.();

  const again = await openApp('/films');
  await listed(again.wrapper);
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({
        section: 'films',
        sort: '-year',
        status: ['wanted'],
      }) as unknown,
    }),
  );
  expect(again.wrapper.get('button[aria-label^="Sort:"]').attributes('aria-label')).toBe(
    'Sort: Year',
  );
});

it('ignores a remembered choice this version does not have', async () => {
  localStorage.setItem(
    'arrhub.library.films',
    JSON.stringify({ sort: 'rating', filter: 'missing' }),
  );
  const { wrapper } = await openApp('/films');
  await listed(wrapper);
  expect(titlesIn(wrapper)).toHaveLength(5);
  expect(wrapper.find('button[aria-label="Sort: Title"]').exists()).toBe(true);
});

it('puts the newest first when sorted by year or by when they were added', async () => {
  const { wrapper } = await openApp('/tv');
  await listed(wrapper);
  await pick(wrapper, 'Sort', 'Year');
  await waitFor(() => titlesIn(wrapper)[0]?.includes('Dandadan'));
  expect(titlesIn(wrapper).at(-1)).toContain('One Piece');
  await pick(wrapper, 'Sort', 'Recently added');
  await waitFor(() => titlesIn(wrapper)[0]?.includes('Severance'));
});

it('filters by name as you type, and says when nothing matches', async () => {
  const { wrapper, router } = await openApp('/films');
  await listed(wrapper);
  await wrapper.get('[role="searchbox"]').setValue('dune');
  await waitFor(() => router.currentRoute.value.query['q'] === 'dune');
  await waitFor(() => titlesIn(wrapper).length === 1);

  await pick(wrapper, 'Filter by status', 'Unmonitored');
  await waitFor(() => wrapper.text().includes('No films are unmonitored and match “dune”.'));
  const clear = wrapper.findAll('button').find((button) => button.text() === 'Clear filters');
  await clear?.trigger('click');
  await waitFor(() => router.currentRoute.value.query['q'] === undefined);
  await waitFor(() => titlesIn(wrapper).length === 5);
});

it('switches to a list from the sort menu', async () => {
  const { wrapper } = await openApp('/films');
  await listed(wrapper);
  await pick(wrapper, 'Sort', 'List');
  await waitFor(() => wrapper.find('ul.flex-col[aria-label="Titles"]').exists());
  expect(localStorage.getItem('library-view')).toBe('list');
  expect(titlesIn(wrapper).find((text) => text.includes('Look Back'))).toContain('Anime');
});

it('adds a film or a show, whichever is open', async () => {
  const { wrapper, router } = await openApp('/films');
  expect(wrapper.get('a[aria-label="Add a film"]').attributes('href')).toBe('/films/add');
  await router.push('/tv');
  await waitFor(() => wrapper.find('a[aria-label="Add a TV show"]').exists());
  expect(wrapper.get('a[aria-label="Add a TV show"]').attributes('href')).toBe('/tv/add');
});

it('says when a section has nothing in it yet', async () => {
  vi.spyOn(api.library, 'list').mockResolvedValue({ items: [], total: 0 });
  const { wrapper } = await openApp('/tv');
  await waitFor(() => wrapper.text().includes('No shows yet'));
});

it('loads again when a download joins or leaves the queue, but not for its progress', async () => {
  let send: (event: ServerEvent) => void = () => undefined;
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return () => undefined;
  });
  const { wrapper } = await openApp('/films');
  await listed(wrapper);
  const { items } = await api.queue.list();
  const list = vi.spyOn(api.library, 'list');
  send({ type: 'queue_progress', items: items.slice(0, 1), removed: [] });
  await waitFor(() => list.mock.calls.length === 1);
  await flushPromises();
  send({ type: 'queue_progress', items: items.slice(0, 1), removed: [] });
  await flushPromises();
  expect(list).toHaveBeenCalledTimes(1);
});
