import type { ServerUpdate } from '@arrhub/contracts';
import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { setSession } from '@/stores/session';

const server = setupServer();
let mock: MockApi | undefined;
let unmount: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
  setSession({ role: 'admin', canDownload: true });
  vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
  mock = createMockApi({ tickMs: 0 });
  server.listen({ onUnhandledFrame: 'error' });
  server.resetHandlers(...mock.handlers);
});
afterEach(() => {
  vi.useRealTimers();
  unmount?.();
  unmount = undefined;
  mock?.stop();
  server.close();
});

const openApp = async (path = '/settings/updates') => {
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
type Wrapper = Awaited<ReturnType<typeof openApp>>;

const button = (wrapper: Wrapper, text: string) =>
  wrapper.findAll('button').find((one) => one.text() === text);

const available: ServerUpdate = {
  version: '0.3.1',
  latest: {
    version: 'v0.4.0',
    notesUrl: 'https://github.com/Breakwell92/ArrHubV2/releases/tag/v0.4.0',
    publishedAt: '2026-12-23T10:00:00Z',
  },
  available: true,
  checkedAt: '2026-12-23T11:00:00Z',
  installer: { ok: true },
};

it('checks, asks first, and follows the update to the end', async () => {
  const wrapper = await openApp();
  await vi.waitFor(() => {
    expect(wrapper.text()).toContain('This server runs ArrHub 2.0.0-mock');
  });
  expect(button(wrapper, 'Update now')).toBeUndefined();
  await button(wrapper, 'Check for updates')?.trigger('click');
  await vi.waitFor(() => {
    expect(wrapper.get('[data-available]').text()).toContain('v2.1.0 is out');
  });
  // Counted in the list of settings, where a phone's More leads.
  expect(wrapper.get('[href="/settings/updates"]').text()).toBe('Updates1');

  const install = vi.spyOn(api.system, 'installUpdate');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await button(wrapper, 'Update now')?.trigger('click');
  await flushPromises();
  expect(install).not.toHaveBeenCalled();
  const confirm = [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find(
    ({ textContent }) => textContent.trim() === 'Update',
  );
  confirm?.click();
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="update-progress"]').text()).toContain('Starting the update');
  });
  expect(install).toHaveBeenCalledOnce();
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(2000);
    expect(wrapper.find('[data-testid="update-progress"]').exists()).toBe(false);
  });
  expect(wrapper.get('[data-current]').text()).toContain('Up to date');
  expect(wrapper.text()).toContain('ArrHub 2.1.0');
});

it('says the server is restarting while it does not answer', async () => {
  const at = new Date().toISOString();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const update = vi
    .spyOn(api.system, 'update')
    .mockResolvedValue({ ...available, install: { state: 'installing', at, version: 'v0.4.0' } });
  const wrapper = await openApp();
  await vi.waitFor(() => {
    expect(wrapper.text()).toContain('Installing v0.4.0');
  });
  update.mockRejectedValue(new TypeError('Failed to fetch'));
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(2000);
    expect(wrapper.text()).toContain('ArrHub is restarting');
  });
});

it('says why an update failed, and offers it again', async () => {
  const message = "v0.4.0 didn't start, so ArrHub went back to v0.3.1.";
  vi.spyOn(api.system, 'update').mockResolvedValue({
    ...available,
    install: { state: 'failed', at: new Date().toISOString(), version: 'v0.4.0', message },
  });
  const wrapper = await openApp();
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="update-failed"]').text()).toContain(message);
  });
  expect(button(wrapper, 'Update now')).toBeDefined();
});

it('says how to turn it on, without a button, when the server is not set up for it', async () => {
  const message = 'Run this once on the server: sudo /opt/arrhub/updates.sh';
  vi.spyOn(api.system, 'update').mockResolvedValue({
    ...available,
    installer: { ok: false, message },
  });
  const wrapper = await openApp();
  await vi.waitFor(() => {
    expect(wrapper.text()).toContain(message);
  });
  expect(button(wrapper, 'Update now')).toBeUndefined();
});

it('never asks about updates for a member', async () => {
  setSession({ role: 'member', canDownload: true });
  const update = vi.spyOn(api.system, 'update');
  const wrapper = await openApp('/settings');
  expect(wrapper.find('[href="/settings/updates"]').exists()).toBe(false);
  expect(update).not.toHaveBeenCalled();
});
