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

const indexer = (wrapper: Awaited<ReturnType<typeof openApp>>['wrapper'], name: string) =>
  wrapper.get(`[data-indexer="${name}"]`);
const button = (
  wrapper: {
    findAll: (
      selector: string,
    ) => { text: () => string; trigger: (event: string) => Promise<void> }[];
  },
  text: string,
) => wrapper.findAll('button').find((candidate) => candidate.text() === text);

it('lists the indexers with their health', async () => {
  const { wrapper } = await openApp('/settings/indexers');
  await waitFor(() => wrapper.find('[data-indexer]').exists());
  expect(indexer(wrapper, 'RuTor').get('[data-testid="health"]').text()).toContain(
    'FlareSolverr did not answer',
  );
  expect(indexer(wrapper, 'My Torznab').text()).toContain('Torznab');
  expect(wrapper.get<HTMLInputElement>('#flaresolverr-url').element.value).toBe(
    'http://192.168.1.10:8191',
  );
});

it('turns an indexer on and off', async () => {
  const update = vi.spyOn(api.indexers, 'update');
  const { wrapper } = await openApp('/settings/indexers');
  await waitFor(() => wrapper.find('[data-indexer="YTS"]').exists());
  const toggle = indexer(wrapper, 'YTS').get('button[role="switch"]');
  expect(toggle.attributes('aria-checked')).toBe('false');
  await toggle.trigger('click');
  await waitFor(() => update.mock.calls.length > 0);
  expect(update.mock.calls[0]?.[0]).toMatchObject({ body: { enabled: true } });
  await waitFor(
    () =>
      indexer(wrapper, 'YTS').get('button[role="switch"]').attributes('aria-checked') === 'true',
  );
});

it('tests a saved indexer', async () => {
  const { wrapper } = await openApp('/settings/indexers');
  await waitFor(() => wrapper.find('[data-indexer="RuTor"]').exists());
  await button(indexer(wrapper, 'RuTor'), 'Test')?.trigger('click');
  await waitFor(() => indexer(wrapper, 'RuTor').find('[data-testid="check-result"]').exists());
  expect(indexer(wrapper, 'RuTor').get('[data-testid="check-result"]').text()).toContain(
    'It did not work',
  );
});

it('adds a Torznab indexer with its key, testing it first', async () => {
  const create = vi.spyOn(api.indexers, 'create');
  const { wrapper } = await openApp('/settings/indexers');
  await waitFor(() => wrapper.find('[data-indexer]').exists());
  await button(wrapper, 'Add indexer')?.trigger('click');
  await wrapper.get('#indexer-new-name').setValue('Jackett');
  await wrapper.get('#indexer-new-url').setValue('http://192.168.1.10:9117/api/v2.0/indexers/all');
  await wrapper.get('#indexer-new-key').setValue('secret-key');
  await button(wrapper, 'Test')?.trigger('click');
  await waitFor(() => wrapper.find('[data-testid="check-result"]').exists());
  await wrapper.findAll('form').at(0)?.trigger('submit');
  await waitFor(() => create.mock.calls.length > 0);
  expect(create.mock.calls[0]?.[0]?.body).toMatchObject({
    kind: 'torznab',
    name: 'Jackett',
    apiKey: 'secret-key',
  });
  await waitFor(() => wrapper.find('[data-indexer="Jackett"]').exists());
});

it('never fills in a saved key when editing', async () => {
  const { wrapper } = await openApp('/settings/indexers');
  await waitFor(() => wrapper.find('[data-indexer="My Torznab"]').exists());
  await button(indexer(wrapper, 'My Torznab'), 'Edit')?.trigger('click');
  expect(wrapper.get('[data-testid="secret-saved"]').text()).toContain('Saved');
  expect(wrapper.findAll('input[type="password"]')).toHaveLength(0);
});

it('turns FlareSolverr off when its address is cleared', async () => {
  const update = vi.spyOn(api.settings, 'update');
  const { wrapper } = await openApp('/settings/indexers');
  await waitFor(() => wrapper.find('#flaresolverr-url').exists());
  await wrapper.get('#flaresolverr-url').setValue('not an address');
  expect(wrapper.text()).toContain('Give an http or https address');
  await wrapper.get('#flaresolverr-url').setValue('');
  await wrapper.findAll('form').at(-1)?.trigger('submit');
  await waitFor(() => update.mock.calls.length > 0);
  expect(update).toHaveBeenCalledWith({ body: { flareSolverrUrl: null } });
});
