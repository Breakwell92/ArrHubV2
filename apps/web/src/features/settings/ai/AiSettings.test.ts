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

const openPage = async () => {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/settings/ai');
  const wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  await waitFor(() => wrapper.find('#ai-local-url').exists());
  return wrapper;
};
type Page = Awaited<ReturnType<typeof openPage>>;

/** Waits until `check` gives something, for answers that take a few turns. */
const waitFor = <T>(check: () => T) =>
  vi.waitFor(() => {
    const value = check();
    if (value === undefined || value === null || value === false) throw new Error('not yet');
    return value;
  });

const card = (wrapper: Page, heading: string) => {
  const found = wrapper
    .findAll('[data-slot="card"]')
    .find((one) => one.find('h2').text() === heading);
  if (!found) throw new Error(`No card ${heading}`);
  return found;
};
const button = (wrapper: Page, heading: string, label: string) => {
  const found = card(wrapper, heading)
    .findAll('button')
    .find((one) => one.text() === label);
  if (!found) throw new Error(`No button ${label}`);
  return found;
};

it('says plainly what the AI sees, and that it never sees TMDB titles', async () => {
  const wrapper = await openPage();
  const note = wrapper.get('[data-testid="ai-privacy"]');
  expect(note.findAll('li').map((item) => item.text())).toEqual([
    'Release names',
    'Indexer details',
    'File lists',
    'Your own settings and choices',
    'Titles or descriptions from TMDB',
    'Keys or passwords',
    'File paths',
  ]);
});

it('saves the local model, and offers an empty password field for its key', async () => {
  const update = vi.spyOn(api.ai, 'updateSettings');
  const wrapper = await openPage();
  expect(wrapper.get<HTMLInputElement>('#ai-local-url').element.value).toBe(
    'http://127.0.0.1:11434/v1',
  );
  const key = wrapper.get<HTMLInputElement>('#ai-local-key');
  expect(key.attributes('type')).toBe('password');
  expect(key.element.value).toBe('');

  await wrapper.get('#ai-local-model').setValue('qwen3:32b');
  await key.setValue('sk-test');
  await wrapper.get('#ai-timeout').setValue('45');
  await card(wrapper, 'Local AI').get('form').trigger('submit');
  await waitFor(() => wrapper.get('[data-testid="local-status"]').text() === 'Saved.');
  expect(update).toHaveBeenCalledExactlyOnceWith({
    body: { local: { model: 'qwen3:32b', apiKey: 'sk-test' }, timeoutSeconds: 45 },
  });
  // The key is saved, and never shown again.
  expect(wrapper.get('#ai-local-key').element.tagName).toBe('SPAN');
});

it('refuses an address it cannot use, and says why', async () => {
  const update = vi.spyOn(api.ai, 'updateSettings');
  const wrapper = await openPage();
  await wrapper.get('#ai-local-url').setValue('http://user:sk-test@127.0.0.1:11434/v1');
  await card(wrapper, 'Local AI').get('form').trigger('submit');
  expect(card(wrapper, 'Local AI').text()).toContain('Put the key in its own field');
  expect(update).not.toHaveBeenCalled();
});

it('tests the local model as typed, without saving it', async () => {
  const update = vi.spyOn(api.ai, 'updateSettings');
  const wrapper = await openPage();
  await button(wrapper, 'Local AI', 'Test connection').trigger('click');
  await waitFor(() => wrapper.find('[data-testid="check-result"]').exists());
  expect(wrapper.get('[data-testid="check-result"]').text()).toContain('It works');

  await wrapper.get('#ai-local-url').setValue('http://model.invalid/v1');
  await button(wrapper, 'Local AI', 'Test connection').trigger('click');
  await waitFor(() => wrapper.get('[data-testid="check-result"]').text().includes('did not work'));
  expect(wrapper.get('[data-testid="check-result"]').text()).toContain(
    'Could not reach model.invalid',
  );
  expect(update).not.toHaveBeenCalled();
});

it('sets a frontier model as the fallback, or no AI', async () => {
  const update = vi.spyOn(api.ai, 'updateSettings');
  const wrapper = await openPage();
  expect(wrapper.find('#ai-frontier-url').exists()).toBe(false);
  await wrapper.get('input[name="ai-fallback"][value="frontier"]').setValue(true);
  expect(wrapper.get<HTMLSelectElement>('#ai-frontier-protocol').element.value).toBe('anthropic');
  await wrapper.get('#ai-frontier-key').setValue('sk-test');
  await card(wrapper, 'Fallback').get('form').trigger('submit');
  await waitFor(() => wrapper.get('[data-testid="fallback-status"]').text() === 'Saved.');
  expect(update).toHaveBeenLastCalledWith({
    body: { fallback: 'frontier', frontier: { protocol: 'anthropic', apiKey: 'sk-test' } },
  });

  await wrapper.get('input[name="ai-fallback"][value="none"]').setValue(true);
  await card(wrapper, 'Fallback').get('form').trigger('submit');
  await waitFor(() => wrapper.get('[data-testid="fallback-status"]').text() === 'Saved.');
  expect(update).toHaveBeenLastCalledWith({ body: { fallback: 'none' } });
});

it('saves the behaviour as it changes, with closest match on by default', async () => {
  const update = vi.spyOn(api.ai, 'updateSettings');
  const wrapper = await openPage();
  const closest = wrapper.get('#ai-auto-pick-closest');
  expect(closest.attributes('aria-checked')).toBe('true');
  await wrapper.get('input[name="ai-auto-grab"][value="always_ask"]').setValue(true);
  await waitFor(() => update.mock.calls.length === 1);
  expect(update).toHaveBeenLastCalledWith({ body: { autoGrab: 'always_ask' } });
  await closest.trigger('click');
  await waitFor(() => update.mock.calls.length === 2);
  expect(update).toHaveBeenLastCalledWith({ body: { autoPickClosest: false } });
  await waitFor(() => closest.attributes('aria-checked') === 'false');
});

it('turns the speech check on with an address, and off again', async () => {
  const update = vi.spyOn(api.ai, 'updateSettings');
  const wrapper = await openPage();
  expect(wrapper.get('[data-testid="speech-state"]').text()).toContain('Off');
  await wrapper.get('#ai-speech-url').setValue('http://127.0.0.1:9000/v1');
  await card(wrapper, 'Speech language check').get('form').trigger('submit');
  await waitFor(() => wrapper.get('[data-testid="speech-state"]').text() === 'On');
  expect(update).toHaveBeenLastCalledWith({
    body: { speechCheckUrl: 'http://127.0.0.1:9000/v1' },
  });
  await button(wrapper, 'Speech language check', 'Turn off').trigger('click');
  await waitFor(() => wrapper.get('[data-testid="speech-state"]').text().startsWith('Off'));
  expect(update).toHaveBeenLastCalledWith({ body: { speechCheckUrl: null } });
});
