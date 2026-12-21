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

it('shows the version, the checks and the disks', async () => {
  const { wrapper } = await openApp('/settings/system');
  await waitFor(() => wrapper.find('[data-disk]').exists());
  expect(wrapper.text()).toContain('ArrHub 2.0.0-mock');
  expect(wrapper.get('[data-check="VPN"]').text()).toContain('Bound to wg0, which is up');
  expect(wrapper.get('[data-check="Download client"]').text()).toContain('Connected');
  expect(wrapper.get('[data-check="AI"]').text()).toContain('The local model');
  expect(wrapper.get('[data-check="Tailscale"]').text()).toBe('Tailscale Answers');
  expect(wrapper.get('[data-check="ffmpeg"]').text()).toBe('ffmpeg Found');
  expect(wrapper.get('[data-check="ffprobe"]').text()).toBe('ffprobe Found');
  const disks = wrapper.findAll('[data-disk]');
  expect(disks.map((disk) => disk.text())).toEqual([
    expect.stringContaining('/media') as string,
    expect.stringContaining('/downloads') as string,
  ]);
  expect(disks[1]?.text()).toContain('95.0 GB free of 1.0 TB');
});

it('says when ffmpeg is not found, and how to fix it', async () => {
  const status = await api.system.status();
  vi.spyOn(api.system, 'status').mockResolvedValue({
    ...status,
    tools: { ffmpeg: { ok: false, message: 'ffmpeg was not found' }, ffprobe: { ok: true } },
  });
  const { wrapper } = await openApp('/settings/system');
  const ffmpeg = await waitFor(() => wrapper.find('[data-check="ffmpeg"]'));
  expect(ffmpeg.text()).toContain('ffmpeg was not found');
  expect(ffmpeg.text()).toContain('Install ffmpeg');
  expect(ffmpeg.text()).toContain('ARRHUB_FFMPEG');
  expect(wrapper.get('[data-check="ffprobe"]').text()).not.toContain('Install');
});
