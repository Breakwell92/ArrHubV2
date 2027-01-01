import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { dualAudio } from '@/features/language-verdict/fixtures';
import { createAppRouter } from '@/router';
import { clearSession, setSession } from '@/stores/session';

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
  clearSession();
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

const server = useMockServer();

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

type Wrapper = Awaited<ReturnType<typeof openTitle>>['wrapper'];
const openSettings = (wrapper: Wrapper) =>
  wrapper.get('[data-testid="title-settings"]').trigger('click');
const buttonNamed = (wrapper: Wrapper, name: string) =>
  wrapper.findAll('button, a').find((item) => item.text() === name);

it('shows a series with its seasons, episodes and files', async () => {
  const { wrapper } = await openTitle('Severance');
  expect(wrapper.text()).toContain('Seasons');
  expect(wrapper.text()).toContain('Season 2');
  expect(wrapper.text()).toMatch(/S02E01/);
  expect(wrapper.text()).toMatch(/Files\s*\d+ files/);
  // Settings stay folded away until asked for.
  expect(wrapper.find('[data-testid="title-language-preference"]').exists()).toBe(false);
  await openSettings(wrapper);
  expect(wrapper.find('[data-testid="title-language-preference"]').exists()).toBe(true);
  expect(document.title).toBe('Severance · ArrHub');
});

it("shows the title's own folder, or else its root folder", async () => {
  const own = await openTitle('Andor');
  await openSettings(own.wrapper);
  const folder = own.wrapper.find('[data-testid="title-folder"]');
  expect(folder.text()).toContain('/media/series/Andor');
  expect(folder.text()).toContain('new downloads go here');
  unmount?.();
  unmount = undefined;

  const root = await openTitle('Severance');
  await openSettings(root.wrapper);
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
  await openSettings(wrapper);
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

it('plays and downloads a film it has, with search only as a way to replace it', async () => {
  const { wrapper } = await openTitle('Dune: Part Two');
  expect(buttonNamed(wrapper, 'Search')).toBeUndefined();
  expect(buttonNamed(wrapper, 'Auto search')).toBeUndefined();
  const search = wrapper.findAll('main a[href^="/search?"]');
  expect(search.map((link) => link.text())).toEqual(['Find a replacement']);
  expect(search[0]?.attributes('href')).toMatch(/titleId=/);
  // Once each, not again beside its only file.
  expect(wrapper.findAll('a[href^="/play/"]')).toHaveLength(1);
  expect(wrapper.findAll('a[href^="/download/"]')).toHaveLength(1);
  expect(wrapper.find('[aria-label$="(coming soon)"]').exists()).toBe(false);
});

it('offers a replacement to admins only', async () => {
  setSession({ ...(await api.session.get()), role: 'member' });
  const { wrapper } = await openTitle('Dune: Part Two');
  expect(wrapper.find('a[href^="/play/"]').exists()).toBe(true);
  expect(buttonNamed(wrapper, 'Find a replacement')).toBeUndefined();
});

it("shows a file's audio language, which opens the reasons for it", async () => {
  const titleId = await idOf('Dune: Part Two');
  const found = await api.library.get({ params: { titleId } });
  vi.spyOn(api.library, 'get').mockResolvedValue({
    ...found,
    files: found.files.map((file) => ({ ...file, verdict: dualAudio })),
  });
  const { wrapper } = await openTitle('Dune: Part Two');
  expect(wrapper.get('[data-testid="language-badge"]').text()).toContain('Dual audio');
  await wrapper.get('button[aria-label^="Language:"]').trigger('click');
  await waitFor(() => document.querySelector('[data-testid="verdict-drawer"]'));
});

it('keeps search for a film it does not have yet', async () => {
  const { wrapper } = await openTitle('Flow');
  expect(buttonNamed(wrapper, 'Search')).toBeDefined();
  expect(buttonNamed(wrapper, 'Find a replacement')).toBeUndefined();
});

it('shows the genres, rating, cast and titles like it', async () => {
  const { wrapper } = await openTitle('Dune: Part Two');
  await waitFor(() => wrapper.find('ul[aria-label="Cast"] [data-person]').exists());
  expect(wrapper.find('[aria-label^="Rated"]').exists()).toBe(true);
  expect(wrapper.findAll('[aria-label="Genres"] li').length).toBeGreaterThan(0);
  expect(wrapper.find('ul[aria-label="More like this"]').exists()).toBe(true);
});

it('is whole without them when the provider fails', async () => {
  server.use(
    http.get('/api/discover/details/:provider/:mediaType/:id', () =>
      HttpResponse.json({}, { status: 502 }),
    ),
  );
  const { wrapper } = await openTitle('Dune: Part Two');
  await flushPromises();
  expect(wrapper.find('ul[aria-label="Cast"]').exists()).toBe(false);
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(buttonNamed(wrapper, 'Play')).toBeDefined();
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

it('offers a magnet link for a downloaded film, to admins only', async () => {
  const { wrapper } = await openTitle('Dune: Part Two');
  await waitFor(() => buttonNamed(wrapper, 'Copy magnet link'));
  unmount?.();

  setSession({ ...(await api.session.get()), role: 'member' });
  const asMember = await openTitle('Dune: Part Two');
  await flushPromises();
  expect(buttonNamed(asMember.wrapper, 'Copy magnet link')).toBeUndefined();
});
