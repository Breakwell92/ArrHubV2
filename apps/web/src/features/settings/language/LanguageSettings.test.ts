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
  vi.restoreAllMocks();
});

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

const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

const checked = (wrapper: ReturnType<typeof mount>, name: string) =>
  wrapper.find<HTMLInputElement>(`input[name="${name}"]:checked`).element.value;

it('shows the defaults, with anime on English preferred, and the threshold', async () => {
  const { wrapper } = await openApp('/settings/language');
  await waitFor(() => wrapper.find('input[name="anime-default"]').exists());
  expect(wrapper.get('h2').text()).toBe('Language');
  expect(checked(wrapper, 'library-default')).toBe('any');
  expect(checked(wrapper, 'anime-default')).toBe('english_preferred');
  expect(wrapper.get('[data-testid="threshold-value"]').text()).toBe('80%');
  expect(wrapper.get<HTMLInputElement>('#confidence-threshold').element.value).toBe('80');
});

it('saves a default as soon as it is chosen', async () => {
  const update = vi.spyOn(api.language, 'updateSettings');
  const { wrapper } = await openApp('/settings/language');
  const original = await waitFor(() =>
    wrapper.find('input[name="library-default"][value="original_preferred"]'),
  );
  await original.setValue(true);
  await waitFor(() => wrapper.text().includes('Saved: Original preferred for the library.'));
  expect(update).toHaveBeenCalledWith({ body: { libraryDefault: 'original_preferred' } });
  expect((await api.language.getSettings()).libraryDefault).toBe('original_preferred');
});

it('saves the threshold when it is let go', async () => {
  const update = vi.spyOn(api.language, 'updateSettings');
  const { wrapper } = await openApp('/settings/language');
  const slider = await waitFor(() => wrapper.find('#confidence-threshold'));
  await slider.setValue('92');
  expect(wrapper.get('[data-testid="threshold-value"]').text()).toBe('92%');
  await slider.trigger('change');
  await waitFor(() => wrapper.text().includes('Saved: 92% confidence.'));
  expect(update).toHaveBeenCalledWith({ body: { confidenceThreshold: 0.92 } });
});

it('lists release groups and indexers by how often their claims held', async () => {
  const { wrapper } = await openApp('/settings/language');
  await waitFor(() => wrapper.find('[data-reputation]').exists());
  const names = wrapper
    .findAll('[data-reputation]')
    .map((row) => row.attributes('data-reputation'));
  expect(names).toEqual(['Yameii', 'Judas', 'FakeSubs', 'Nyaa']);
  expect(wrapper.get('[data-reputation="Judas"]').text()).toContain('Dual audio: held 41 of 42');
  expect(wrapper.get('[data-reputation="Judas"]').text()).toContain('98%');
  expect(wrapper.get('[data-reputation="FakeSubs"] .text-destructive').text()).toBe('18%');
});

it('says when there is no reputation yet', async () => {
  vi.spyOn(api.language, 'reputation').mockResolvedValue({ items: [], total: 0 });
  const { wrapper } = await openApp('/settings/language');
  await waitFor(() => wrapper.text().includes('Nothing yet'));
});
