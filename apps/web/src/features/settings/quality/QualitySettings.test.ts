import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

// jsdom has no ResizeObserver, which the slider uses to measure its thumbs.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {
      return undefined;
    }
    unobserve() {
      return undefined;
    }
    disconnect() {
      return undefined;
    }
  },
);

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

const row = (wrapper: Awaited<ReturnType<typeof openApp>>['wrapper'], quality: string) =>
  wrapper.get(`[data-size-limit="${quality}"]`);

it('shows each allowed quality in MB per minute, with GB for a film and an episode', async () => {
  const { wrapper } = await openApp('/settings/quality');
  await waitFor(() => wrapper.find('[data-size-limit]').exists());
  expect(wrapper.findAll('[data-size-limit]')).toHaveLength(3);
  const webdl = row(wrapper, 'WEBDL-1080p');
  expect(webdl.get('[data-testid="mb-per-minute"]').text()).toContain('5 MB/min to 80 MB/min');
  // 80 MB a minute is 9.4 GB for 2 hours and 3.5 GB for 45 minutes.
  expect(webdl.get('[data-testid="gb-preview"]').text()).toContain('0.6–9.4 GB');
  expect(webdl.get('[data-testid="gb-preview"]').text()).toContain('0.2–3.5 GB');
  const thumbs = webdl.findAll('[role="slider"]');
  expect(thumbs.map((thumb) => thumb.attributes('aria-label'))).toEqual([
    'Minimum for WEBDL-1080p',
    'Preferred for WEBDL-1080p',
    'Maximum for WEBDL-1080p',
  ]);
});

it('moves a limit with the keyboard and saves the profile', async () => {
  const update = vi.spyOn(api.quality, 'updateProfile');
  const { wrapper } = await openApp('/settings/quality');
  await waitFor(() => wrapper.find('[data-size-limit]').exists());
  const maximum = row(wrapper, 'WEBDL-1080p').findAll('[role="slider"]')[2];
  await maximum?.trigger('focus');
  await maximum?.trigger('keydown', { key: 'ArrowRight' });
  await waitFor(() => row(wrapper, 'WEBDL-1080p').text().includes('5 MB/min to 81 MB/min'));
  await maximum?.trigger('keydown', { key: 'End' });
  await waitFor(() => row(wrapper, 'WEBDL-1080p').text().includes('to no limit'));
  expect(row(wrapper, 'WEBDL-1080p').get('[data-testid="gb-preview"]').text()).toContain(
    '0.6 GB and up',
  );

  await wrapper.get('form').trigger('submit');
  await waitFor(() => update.mock.calls.length > 0);
  const limits = update.mock.calls[0]?.[0]?.body?.sizeLimits ?? [];
  expect(limits.find(({ quality }) => quality === 'WEBDL-1080p')).toEqual({
    quality: 'WEBDL-1080p',
    minMbPerMinute: 5,
    preferredMbPerMinute: 40,
  });
  await waitFor(() => wrapper.text().includes('Saved 1080p.'));
});

it('makes a new profile, and refuses one without a name', async () => {
  const create = vi.spyOn(api.quality, 'createProfile');
  const { wrapper } = await openApp('/settings/quality');
  await waitFor(() => wrapper.find('[data-size-limit]').exists());
  const newButton = wrapper.findAll('button').find((button) => button.text() === 'New');
  await newButton?.trigger('click');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.text()).toContain('Give it a name.');
  expect(create).not.toHaveBeenCalled();
  await wrapper.get('#profile-name').setValue('Small');
  await wrapper.get('form').trigger('submit');
  await waitFor(() => create.mock.calls.length > 0);
  await waitFor(() => wrapper.text().includes('Saved Small.'));
  expect(
    wrapper.get<HTMLSelectElement>('#profile-choice').element.selectedOptions[0]?.text,
  ).toContain('Small');
});

it('explains why a profile in use is not deleted', async () => {
  const { wrapper } = await openApp('/settings/quality');
  await waitFor(() => wrapper.find('[data-size-limit]').exists());
  const remove = wrapper.findAll('button').find((button) => button.text() === 'Delete');
  await remove?.trigger('click');
  await flushPromises();
  const confirm = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
  ].find((button) => button.textContent.includes('Delete profile'));
  confirm?.click();
  await waitFor(() => document.body.textContent.includes('Titles still use this profile'));
});

it('sets the default profile for each media type', async () => {
  const update = vi.spyOn(api.settings, 'update');
  const { wrapper } = await openApp('/settings/quality');
  await waitFor(() => wrapper.find('#default-profile-anime').exists());
  await wrapper.get('#default-profile-anime').setValue('');
  await waitFor(() => update.mock.calls.length > 0);
  expect(update).toHaveBeenCalledWith({ body: { defaultQualityProfiles: { anime: null } } });
});
