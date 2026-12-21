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

const results = (wrapper: Awaited<ReturnType<typeof openApp>>['wrapper']) =>
  wrapper.findAll('[aria-label="Results"] li');

it('searches the metadata providers as you type', async () => {
  const { wrapper, router } = await openApp('/library/add');
  expect(wrapper.text()).toContain('Look something up');
  await wrapper.get('input[type="search"]').setValue('bear');
  await waitFor(() => router.currentRoute.value.query['q'] === 'bear');
  await waitFor(() => results(wrapper).length > 0);
  expect(results(wrapper)[0]?.text()).toContain('The Bear');
});

it('marks what is already in the library, with a link to it', async () => {
  const { wrapper } = await openApp('/library/add?q=wild');
  await waitFor(() => results(wrapper).length > 0);
  const link = wrapper.get('[aria-label="Results"] a');
  expect(link.text()).toContain('In library');
  expect(link.attributes('href')).toMatch(/^\/library\/[\w-]+$/);
});

it('adds a title with the chosen profile and folder, then opens it', async () => {
  const add = vi.spyOn(api.library, 'add');
  const { wrapper, router } = await openApp('/library/add?q=bear');
  await waitFor(() => results(wrapper).length > 0);
  await wrapper.get('[aria-label="Add The Bear"]').trigger('click');

  const form = await waitFor(() => document.querySelector('[role="dialog"] form'));
  const quality = await waitFor(() => {
    const select = form.querySelector<HTMLSelectElement>('#add-quality');
    return select && select.value !== '' ? select : undefined;
  });
  const folder = form.querySelector<HTMLSelectElement>('#add-folder');
  expect(folder?.value).toBe('/media/series');
  const search = form.querySelector<HTMLButtonElement>('#add-search');
  search?.click();
  form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();

  await waitFor(() => /^\/library\/[\w-]+$/.test(router.currentRoute.value.path));
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({
      mediaType: 'series',
      monitored: true,
      searchNow: false,
      qualityProfileId: quality.value,
      rootFolder: '/media/series',
    }) as unknown,
  });
  await waitFor(() => wrapper.find('h1').text() === 'The Bear');
});

it('adds a title with its own language preference, or leaves it on the default', async () => {
  const add = vi.spyOn(api.library, 'add');
  const { wrapper, router } = await openApp('/library/add?q=bear');
  await waitFor(() => results(wrapper).length > 0);
  await wrapper.get('[aria-label="Add The Bear"]').trigger('click');

  const form = await waitFor(() => document.querySelector('[role="dialog"] form'));
  // The default for a series is the library's, which the mock sets to any language.
  const following = await waitFor(() => {
    const choice = form.querySelector('[data-choice="default"]');
    return choice?.textContent.includes('Any language') ? choice : undefined;
  });
  expect(following.querySelector<HTMLInputElement>('input')?.checked).toBe(true);
  expect(form.querySelector('[data-choice="english_required"]')?.textContent).toContain(
    'Only grab releases with English audio',
  );
  form.querySelector<HTMLInputElement>('[data-choice="english_required"] input')?.click();
  await waitFor(() => form.querySelector<HTMLSelectElement>('#add-quality')?.value);
  form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();

  await waitFor(() => /^\/library\/[\w-]+$/.test(router.currentRoute.value.path));
  expect(add).toHaveBeenCalledWith({
    body: expect.objectContaining({ languagePreference: 'english_required' }) as unknown,
  });
});

it("preselects the media type's default quality profile from the settings", async () => {
  const { defaultQualityProfiles } = await api.settings.get();
  const { wrapper } = await openApp('/library/add?q=spirited');
  await waitFor(() => results(wrapper).length > 0);
  await wrapper.get('[aria-label="Add Spirited Away"]').trigger('click');

  const form = await waitFor(() => document.querySelector('[role="dialog"] form'));
  const quality = await waitFor(() => {
    const select = form.querySelector<HTMLSelectElement>('#add-quality');
    return select && select.value !== '' ? select : undefined;
  });
  expect(quality.value).toBe(defaultQualityProfiles.film);
  // Not just the first profile.
  expect(quality.options[0]?.value).not.toBe(defaultQualityProfiles.film);
});

it('finds only what belongs in the section it adds to', async () => {
  const names = (wrapper: Awaited<ReturnType<typeof openApp>>['wrapper']) =>
    results(wrapper).map((result) => result.text());
  // Every description in the mock has an "a", so this finds them all.
  const films = await openApp('/films/add?q=a');
  await waitFor(() => results(films.wrapper).length > 0);
  expect(films.wrapper.get('h1').text()).toBe('Add a film');
  expect(names(films.wrapper).some((text) => text.includes('Spirited Away'))).toBe(true);
  expect(names(films.wrapper).some((text) => text.includes('Look Back'))).toBe(true);
  expect(names(films.wrapper).some((text) => text.includes('Dandadan'))).toBe(false);
  unmount?.();

  const { wrapper } = await openApp('/tv/add?q=a');
  await waitFor(() => results(wrapper).length > 0);
  expect(names(wrapper).some((text) => text.includes('Dandadan'))).toBe(true);
  expect(names(wrapper).some((text) => text.includes('Look Back'))).toBe(false);
});
