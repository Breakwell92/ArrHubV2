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

const idOf = async (name: string) => {
  const { items } = await api.library.list({ query: { search: name } });
  const found = items.find((title) => title.title === name);
  if (!found) throw new Error(`${name} is not in the mock`);
  return found.id;
};

const openTitle = async (name: string) => {
  const opened = await openApp(`/library/${await idOf(name)}`);
  await waitFor(() => opened.wrapper.find('h1').text() === name);
  return opened;
};

it('shows a series with its seasons, episodes and files', async () => {
  const { wrapper } = await openTitle('Severance');
  expect(wrapper.text()).toContain('Seasons');
  expect(wrapper.text()).toContain('Season 2');
  expect(wrapper.text()).toMatch(/S02E01/);
  expect(wrapper.text()).toMatch(/Files\s*\d+ files/);
  expect(wrapper.find('[data-testid="title-language-preference"]').exists()).toBe(true);
  expect(document.title).toBe('Severance · ArrHub');
});

it("shows the title's own folder, or else its root folder", async () => {
  const own = await openTitle('Andor');
  const folder = own.wrapper.find('[data-testid="title-folder"]');
  expect(folder.text()).toContain('/media/series/Andor');
  expect(folder.text()).toContain('new downloads go here');
  unmount?.();
  unmount = undefined;

  const root = await openTitle('Severance');
  const rootFolder = root.wrapper.find('[data-testid="title-folder"]');
  expect(rootFolder.text()).toContain('/media/series');
  expect(rootFolder.text()).not.toContain('new downloads go here');
});

it('monitors and stops monitoring an episode', async () => {
  const update = vi.spyOn(api.library, 'setEpisodeMonitored');
  const { wrapper } = await openTitle('Severance');
  const episode = wrapper.get('[aria-label="Monitor S02E04"]');
  expect(episode.attributes('aria-checked')).toBe('true');
  await episode.trigger('click');
  await waitFor(() => update.mock.calls.length === 1);
  await flushPromises();
  expect(wrapper.get('[aria-label="Monitor S02E04"]').attributes('aria-checked')).toBe('false');
  const saved = await api.library.get({ params: { titleId: await idOf('Severance') } });
  expect(
    saved.episodes.find((item) => item.seasonNumber === 2 && item.episodeNumber === 4),
  ).toMatchObject({ monitored: false });
});

it('changes the quality profile and monitoring of the title', async () => {
  const { wrapper } = await openTitle('Dune: Part Two');
  const select = wrapper.get<HTMLSelectElement>('#title-quality');
  await waitFor(() => select.element.options.length > 1);
  const other = [...select.element.options].find((option) => !option.selected && !option.disabled);
  await select.setValue(other?.value);
  // One change at a time: the switch waits for the profile to save.
  await waitFor(() => !select.element.disabled);
  await wrapper.get('#title-monitored').trigger('click');
  await flushPromises();
  const saved = await api.library.get({ params: { titleId: await idOf('Dune: Part Two') } });
  expect(saved.qualityProfileId).toBe(other?.value);
  expect(saved.monitored).toBe(false);
  expect(wrapper.text()).toContain('Not monitored');
});

it('links to search, and to play and download the film', async () => {
  const { wrapper } = await openTitle('Dune: Part Two');
  const search = wrapper.get('a[href^="/search"]');
  expect(search.attributes('href')).toMatch(/titleId=/);
  expect(wrapper.find('a[href^="/play/"]').exists()).toBe(true);
  expect(wrapper.find('a[href^="/download/"]').exists()).toBe(true);
  expect(wrapper.find('[aria-label$="(coming soon)"]').exists()).toBe(false);
});

it('starts an automatic search', async () => {
  const automatic = vi.spyOn(api.search, 'automatic');
  const { wrapper } = await openTitle('Flow');
  const button = wrapper.findAll('button').find((item) => item.text().includes('Auto search'));
  await button?.trigger('click');
  await waitFor(() => wrapper.text().includes('Searching in the background'));
  expect(automatic).toHaveBeenCalledWith({ body: { titleId: await idOf('Flow') } });
});

it('says when the title is not in the library', async () => {
  const { wrapper } = await openApp('/library/00000000-0000-4000-8000-0000000000ff');
  await waitFor(() => wrapper.text().includes('Not in the library'));
});

it('removes the title from its menu, then says so in the library', async () => {
  const { wrapper, router } = await openTitle('Severance');
  const menu = wrapper.find('button[aria-label="More actions"]');
  await menu.trigger('keydown', { key: 'Enter' });
  const item = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((candidate) =>
      candidate.textContent.includes('Remove from library'),
    ),
  );
  item.click();
  const dialog = await waitFor(() => document.querySelector('[role="alertdialog"]'));
  expect(dialog.textContent).toContain('Remove Severance?');
  const confirm = [...dialog.querySelectorAll('button')].find(
    (candidate) => candidate.textContent.trim() === 'Remove from library',
  );
  confirm?.click();

  await waitFor(() => router.currentRoute.value.path === '/tv');
  await waitFor(() =>
    document
      .querySelector('[data-testid="announcement"]')
      ?.textContent.includes('Removed Severance from the library'),
  );
  const { items } = await api.library.list({ query: { search: 'Severance' } });
  expect(items.some((title) => title.title === 'Severance')).toBe(false);
});

it.each([
  ['Dune: Part Two', 'Films', '/films'],
  // An anime film, and an anime series.
  ['Look Back', 'Films', '/films'],
  ['Dandadan', 'TV shows', '/tv'],
])('marks %s as part of %s, and goes back there', async (name, label, path) => {
  const { wrapper, router } = await openTitle(name);
  expect(wrapper.get('[aria-current="page"]').text()).toBe(label);
  const back = wrapper.findAll('main button').find((button) => button.text() === label);
  await back?.trigger('click');
  await waitFor(() => router.currentRoute.value.path === path);
});
