import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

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
  return wrapper;
};

const field = (wrapper: Awaited<ReturnType<typeof openApp>>, id: string) =>
  wrapper.get<HTMLInputElement>(`#${id}`);

it('shows the saved addresses, and saves and remembers changes', async () => {
  const wrapper = await openApp('/settings/remote-access');
  await vi.waitFor(() => {
    expect(field(wrapper, 'address-lan').element.value).toBe('http://192.168.1.10:4848');
  });
  expect(field(wrapper, 'address-tailscale').element.value).toBe('https://media.example.ts.net');
  expect(wrapper.get('[data-open-at]').text()).toContain("won't switch");

  await field(wrapper, 'address-lan').setValue('');
  await field(wrapper, 'address-tailscale').setValue('https://arrhub.tail1234.ts.net');
  await wrapper.get('form').trigger('submit');
  await vi.waitFor(() => {
    expect(wrapper.text()).toContain('Saved.');
  });
  expect((await api.settings.get()).addresses).toEqual({
    tailscale: 'https://arrhub.tail1234.ts.net',
  });
  expect(JSON.parse(localStorage.getItem('arrhub.addresses') ?? '')).toEqual({
    tailscale: 'https://arrhub.tail1234.ts.net',
  });
});

it('refuses an address that is not http or https', async () => {
  const wrapper = await openApp('/settings/remote-access');
  await vi.waitFor(() => {
    expect(field(wrapper, 'address-lan').element.value).not.toBe('');
  });
  await field(wrapper, 'address-tailscale').setValue('media.example.ts.net');
  expect(wrapper.text()).toContain('Give an http or https address');
  expect(wrapper.get('button[type="submit"]').attributes()).toHaveProperty('disabled');
});
