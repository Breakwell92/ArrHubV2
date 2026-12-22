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

const form = (wrapper: Awaited<ReturnType<typeof openApp>>['wrapper']) => wrapper.get('form');

it('shows that a password is saved, without showing it', async () => {
  const { wrapper } = await openApp('/settings/download-client');
  await waitFor(() => wrapper.find('#qbit-url').exists());
  expect(wrapper.get<HTMLInputElement>('#qbit-url').element.value).toBe('http://192.168.1.10:8080');
  expect(wrapper.get('[data-testid="secret-saved"]').text()).toContain('Saved');
  expect(wrapper.find('#qbit-password').element.tagName).toBe('SPAN');
  await wrapper.get('button:not([type="submit"])').trigger('click');
  const replaced = wrapper.get<HTMLInputElement>('input#qbit-password');
  expect(replaced.element.value).toBe('');
  expect(replaced.attributes('type')).toBe('password');
});

it('refuses categories that are not its own, and says why', async () => {
  const update = vi.spyOn(api.downloadClient, 'update');
  const { wrapper } = await openApp('/settings/download-client');
  await waitFor(() => wrapper.find('#qbit-category-film').exists());
  // The mock's categories predate the rule.
  expect(wrapper.text()).toContain('so the categories of Radarr and Sonarr are never touched');
  await form(wrapper).trigger('submit');
  expect(update).not.toHaveBeenCalled();

  await wrapper.get('#qbit-category-film').setValue('arrhub-films');
  await wrapper.get('#qbit-category-series').setValue('arrhub-series');
  await wrapper.get('#qbit-category-anime').setValue('arrhub-anime');
  expect(wrapper.findAll('[data-slot="field-error"]')).toHaveLength(0);
  await form(wrapper).trigger('submit');
  await waitFor(() => wrapper.get('[data-testid="save-status"]').text() === 'Saved.');
  expect(update).toHaveBeenCalledExactlyOnceWith({
    body: { categories: { film: 'arrhub-films', series: 'arrhub-series', anime: 'arrhub-anime' } },
  });
});

it('replaces the password only when a new one is typed', async () => {
  const update = vi.spyOn(api.downloadClient, 'update');
  const { wrapper } = await openApp('/settings/download-client');
  await waitFor(() => wrapper.find('#qbit-category-film').exists());
  for (const mediaType of ['film', 'series', 'anime']) {
    await wrapper.get(`#qbit-category-${mediaType}`).setValue(`arrhub-${mediaType}`);
  }
  const replace = wrapper.findAll('button').find((button) => button.text() === 'Replace');
  await replace?.trigger('click');
  await wrapper.get('input#qbit-password').setValue('hunter2');
  await form(wrapper).trigger('submit');
  await waitFor(() => update.mock.calls.length > 0);
  expect(update.mock.calls[0]?.[0]?.body).toMatchObject({ password: 'hunter2' });
  await waitFor(() => wrapper.find('[data-testid="secret-saved"]').exists());
});

it('tests the connection and VPN without saving', async () => {
  const update = vi.spyOn(api.downloadClient, 'update');
  const { wrapper } = await openApp('/settings/download-client');
  await waitFor(() => wrapper.find('#qbit-vpn').exists());
  await wrapper.get('#qbit-vpn').setValue('tun0');
  const test = wrapper.findAll('button').find((button) => button.text().includes('Test'));
  await test?.trigger('click');
  await waitFor(() => wrapper.find('[data-testid="check-result"]').exists());
  expect(wrapper.get('[data-testid="check-result"]').text()).toContain('bound to wg0');
  expect(update).not.toHaveBeenCalled();
});

it('tests the container setting before it is saved', async () => {
  const test = vi.spyOn(api.downloadClient, 'test');
  const { wrapper } = await openApp('/settings/download-client');
  await waitFor(() => wrapper.find('#qbit-container').exists());
  expect(wrapper.text()).toContain('qBittorrent runs in a container');
  const toggle = wrapper.get('#qbit-container');
  expect(toggle.attributes('aria-checked')).toBe('false');
  await toggle.trigger('click');
  expect(toggle.attributes('aria-checked')).toBe('true');
  expect(wrapper.get('[data-testid="save-status"]').text()).toBe('Not saved yet');
  const button = wrapper.findAll('button').find((found) => found.text().includes('Test'));
  await button?.trigger('click');
  await waitFor(() => test.mock.calls.length > 0);
  expect(test.mock.calls[0]?.[0]?.body).toEqual({ inContainer: true });
});

it('stops seeding at the limits given', async () => {
  const update = vi.spyOn(api.settings, 'update');
  const { wrapper } = await openApp('/settings/download-client');
  await waitFor(() => wrapper.find('#seed-hours').exists());
  expect(wrapper.get<HTMLInputElement>('#seed-hours').element.value).toBe('168');
  await wrapper.get('#seed-ratio').setValue('');
  await wrapper.get('#seed-hours').setValue('24');
  await wrapper.findAll('form')[1]?.trigger('submit');
  await waitFor(() => update.mock.calls.length > 0);
  expect(update).toHaveBeenCalledWith({ body: { seedRatio: null, seedMinutes: 1440 } });
});
