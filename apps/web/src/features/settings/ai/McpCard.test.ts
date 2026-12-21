import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/api';
import McpCard from './McpCard.vue';

/** Answers the app's API from the contract's mock server in each test, with fresh data. */
const server = setupServer();
let mock: MockApi | undefined;
let unmount: (() => void) | undefined;
beforeEach(() => {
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

const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

const openCard = async () => {
  const wrapper = mount(McpCard, {
    global: { plugins: [createPinia()] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  await waitFor(() => wrapper.find('[data-testid="mcp-token-state"]').exists());
  return wrapper;
};

const buttonIn = (root: ParentNode, label: string) => {
  const found = [...root.querySelectorAll('button')].find(
    (one) => one.textContent.trim() === label,
  );
  if (!found) throw new Error(`No button ${label}`);
  return found;
};

it('makes a token and shows it once, until it is put away', async () => {
  const wrapper = await openCard();
  expect(wrapper.get('[data-testid="mcp-token-state"]').text()).toContain('No token yet');
  await wrapper.get('button').trigger('click');
  await waitFor(() => wrapper.find('[data-testid="mcp-new-token"]').exists());
  const shown = wrapper.get<HTMLInputElement>('input[aria-label="New MCP token"]');
  expect(shown.element.value).toBe('mock-mcp-token-1');
  expect(shown.attributes('readonly')).toBeDefined();
  expect(wrapper.get('[data-testid="mcp-token-state"]').text()).toContain('A token is set');

  buttonIn(wrapper.element as HTMLElement, 'Done').click();
  await flushPromises();
  expect(wrapper.find('[data-testid="mcp-new-token"]').exists()).toBe(false);
  expect(wrapper.text()).not.toContain('mock-mcp-token-1');
});

it('asks before rotating a token in use, then shows the new one', async () => {
  const rotate = vi.spyOn(api.ai, 'rotateMcpToken');
  const wrapper = await openCard();
  await wrapper.get('button').trigger('click');
  await waitFor(() => wrapper.find('[data-testid="mcp-new-token"]').exists());
  buttonIn(wrapper.element as HTMLElement, 'Done').click();
  await flushPromises();

  buttonIn(wrapper.element as HTMLElement, 'Rotate token').click();
  await waitFor(() => document.body.querySelector('[role="alertdialog"]'));
  expect(rotate).toHaveBeenCalledOnce();
  const dialog = document.body.querySelector<HTMLElement>('[role="alertdialog"]');
  expect(dialog?.textContent).toContain('The old token stops working at once');
  if (!dialog) return;
  buttonIn(dialog, 'Rotate token').click();
  await waitFor(() => wrapper.find('[data-testid="mcp-new-token"]').exists());
  expect(rotate).toHaveBeenCalledTimes(2);
  expect(wrapper.get<HTMLInputElement>('input[aria-label="New MCP token"]').element.value).toBe(
    'mock-mcp-token-2',
  );
});

it('keeps the MCP server to the home network until told otherwise', async () => {
  const update = vi.spyOn(api.ai, 'updateMcp');
  const wrapper = await openCard();
  const home = wrapper.get('#mcp-home-only');
  expect(home.attributes('aria-checked')).toBe('true');
  await home.trigger('click');
  await waitFor(() => home.attributes('aria-checked') === 'false');
  expect(update).toHaveBeenCalledExactlyOnceWith({ body: { homeNetworkOnly: false } });
  expect(wrapper.get('[data-testid="mcp-status"]').text()).toBe(
    'Saved: from anywhere it can reach.',
  );
});
