import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';
import { clearSession, setSession } from '@/stores/session';
import { cameFrom } from './came-from';

const server = setupServer();
let mock: MockApi | undefined;
let unmount: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
  clearSession();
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
  return wrapper;
};
const setUpLinear = () =>
  api.feedback.updateConfig({
    body: { apiKey: 'lin_api_mock', project: { id: 'mock-project-arrhub', name: 'ArrHub V2' } },
  });

it('points to the settings until Linear is set up', async () => {
  const wrapper = await open('/feedback');
  expect(wrapper.get('[data-testid="not-set-up"] a').attributes('href')).toBe('/settings/feedback');
  expect(wrapper.find('form').exists()).toBe(false);
});

it('sends a feature request and links to its ticket', async () => {
  await setUpLinear();
  const send = vi.spyOn(api.feedback, 'send');
  const wrapper = await open('/feedback');
  const feature = wrapper.findAll('button').find((one) => one.text() === 'Feature request');
  await feature?.trigger('click');
  await wrapper.get('#feedback-title').setValue('Sort the queue');
  await wrapper.get('#feedback-details').setValue('By size.');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(send.mock.calls[0]?.[0].body).toMatchObject({
    kind: 'feature',
    title: 'Sort the queue',
    details: 'By size.',
  });
  const link = wrapper.get('[data-testid="sent"] a');
  expect(link.text()).toBe('MOCK-1');
  expect(link.attributes('href')).toBe('https://linear.app/mock/issue/MOCK-1');
});

it('lets a member send one, without the settings or a link to Linear', async () => {
  setSession({ role: 'member', canDownload: true });
  const getConfig = vi.spyOn(api.feedback, 'getConfig');
  vi.spyOn(api.feedback, 'send').mockResolvedValue({ identifier: 'DEV-1' });
  const wrapper = await open('/feedback');
  await wrapper.get('#feedback-title').setValue('Subtitles are late');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(wrapper.get('[data-testid="sent"]').text()).toContain('Thank you');
  expect(wrapper.find('[data-testid="sent"] a').exists()).toBe(false);
  expect(getConfig).not.toHaveBeenCalled();
});

it('asks for a title, and keeps what was typed when sending fails', async () => {
  await setUpLinear();
  const send = vi.spyOn(api.feedback, 'send').mockRejectedValue(new Error('offline'));
  const wrapper = await open('/feedback');
  await wrapper.get('#feedback-details').setValue('It stays at 99%.');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.text()).toContain('Give it a title.');
  expect(send).not.toHaveBeenCalled();

  await wrapper.get('#feedback-title').setValue('The queue is stuck');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("It wasn't sent");
  expect(wrapper.get<HTMLTextAreaElement>('#feedback-details').element.value).toBe(
    'It stays at 99%.',
  );
});

it('lists projects with a key, then saves both', async () => {
  const save = vi.spyOn(api.feedback, 'updateConfig');
  const wrapper = await open('/settings/feedback');
  await wrapper.get('#feedback-key').setValue('lin_api_mock');
  await wrapper.get('[data-action="test"]').trigger('click');
  await flushPromises();
  await wrapper.get('#feedback-project').setValue('mock-project-arrhub');
  await wrapper.get('[data-action="save"]').trigger('click');
  await flushPromises();
  expect(save).toHaveBeenCalledWith({
    body: { apiKey: 'lin_api_mock', project: { id: 'mock-project-arrhub', name: 'ArrHub V2' } },
  });
  expect(wrapper.html()).not.toContain('lin_api_mock');
  expect(wrapper.get<HTMLSelectElement>('#feedback-project').element.value).toBe(
    'mock-project-arrhub',
  );
});

it('takes the page someone came from without its query', () => {
  const from = (back: unknown) => cameFrom({ options: { history: { state: { back } } } } as never);
  expect(from('/search?query=Dune')).toBe('/search');
  expect(from('/settings/feedback')).toBeUndefined();
  expect(from(null)).toBeUndefined();
});
