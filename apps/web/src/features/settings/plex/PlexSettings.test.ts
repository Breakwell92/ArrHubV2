import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { plexApi } from './plex-api';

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
  await router.push('/settings/plex');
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

it('tests the address and token, lists the libraries, then saves', async () => {
  const test = vi.spyOn(plexApi, 'test');
  const save = vi.spyOn(plexApi, 'save');
  const wrapper = await openPage();
  await wrapper.get('#plex-url').setValue('http://127.0.0.1:32400');
  await wrapper.get('#plex-token').setValue('a-plex-token');

  await wrapper.get('[data-action="test"]').trigger('click');
  await flushPromises();
  expect(test).toHaveBeenCalledWith({ url: 'http://127.0.0.1:32400', token: 'a-plex-token' });
  expect(wrapper.get('[data-testid="check-result"]').text()).toContain('Plex has 2 libraries.');
  expect(wrapper.get('[data-testid="sections"]').text()).toContain('/srv/media/TV Shows');

  await wrapper.get('[data-action="save"]').trigger('click');
  await flushPromises();
  expect(save).toHaveBeenCalledWith({ url: 'http://127.0.0.1:32400', token: 'a-plex-token' });
  // The token is saved, so it shows as kept, never as text.
  expect(wrapper.find('#plex-token input, input#plex-token').exists()).toBe(false);
  expect(wrapper.html()).not.toContain('a-plex-token');
});

it('drops a test result once the address changes', async () => {
  const wrapper = await openPage();
  await wrapper.get('#plex-url').setValue('http://127.0.0.1:32400');
  await wrapper.get('#plex-token').setValue('a-plex-token');
  await wrapper.get('[data-action="test"]').trigger('click');
  await flushPromises();
  expect(wrapper.find('[data-testid="sections"]').exists()).toBe(true);
  await wrapper.get('#plex-url').setValue('http://127.0.0.1:32401');
  expect(wrapper.find('[data-testid="sections"]').exists()).toBe(false);
  expect(wrapper.find('[data-testid="check-result"]').exists()).toBe(false);
});

it('refuses an address that is not one', async () => {
  const save = vi.spyOn(plexApi, 'save');
  const wrapper = await openPage();
  await wrapper.get('#plex-url').setValue('plex');
  await wrapper.get('[data-action="save"]').trigger('click');
  await flushPromises();
  expect(save).not.toHaveBeenCalled();
  expect(wrapper.text()).toContain('Give an http or https address');
});
