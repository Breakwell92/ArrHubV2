import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { getDeviceToken } from '@/api/device-token';
import { createAppRouter } from '@/router';

let unmount: () => void;
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items: [], total: 0 });
});
afterEach(() => {
  unmount();
});

const signIn = async (next: string) => {
  const router = createAppRouter(createMemoryHistory());
  await router.push({ name: 'sign-in', query: { next } });
  const wrapper = mount(RouterView, { global: { plugins: [createPinia(), router] } });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  await wrapper.get('button:not([type=submit])').trigger('click');
  await wrapper.get('input').setValue(' a-token-of-sixteen ');
  await wrapper.get('form').trigger('submit');
  return {
    landsOn: (path: string) =>
      vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe(path);
      }),
  };
};

it('keeps the token, and goes back where it was', async () => {
  await (await signIn('/queue?page=2')).landsOn('/queue?page=2');
  expect(getDeviceToken()).toBe('a-token-of-sixteen');
});

it.each(['//example.com', '/\\example.com', 'https://example.com'])(
  'never leaves the app for %s',
  async (next) => {
    await (await signIn(next)).landsOn('/films');
  },
);
