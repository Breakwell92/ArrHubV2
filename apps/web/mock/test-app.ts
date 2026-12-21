import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

/**
 * For the player and download tests: the whole app on a path, answered by the contract's mock
 * server with fresh data each test. Call `useTestApp()` at the top of a test file.
 */
export const useTestApp = () => {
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

  const open = async (path: string) => {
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

  /** Moves the mock's simulation on a step, such as a copy's progress. */
  const tick = () => {
    mock?.tick();
  };

  return { server, open, tick };
};

/** Waits until something is there, for answers that take a few turns. */
export const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

/** The library detail of the first title whose name matches. */
export const titleNamed = async (name: string) => {
  const { items } = await api.library.list({ query: { search: name } });
  const first = items[0];
  if (!first) throw new Error(`No title named ${name}`);
  return api.library.get({ params: { titleId: first.id } });
};
