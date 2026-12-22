import type { ServerEvent } from '@arrhub/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

const setWide = (wide: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) =>
    Object.assign(new EventTarget(), {
      matches: wide && query.includes('min-width'),
      media: query,
    }),
  );
};

let send: (event: ServerEvent) => void;
const stop = vi.fn();
let unmount: () => void;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return stop;
  });
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items: [], total: 3 });
});
afterEach(() => {
  unmount();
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
const badge = '[href="/attention"]';

it('counts what needs attention, from the API and then from events', async () => {
  setWide(true);
  const { wrapper } = await open('/films');
  expect(wrapper.get(badge).text()).toBe('Needs attention3');
  send({
    type: 'attention_resolved',
    attentionItemId: '00000001-0000-4000-8000-000000000001' as never,
    openCount: 0,
  });
  await flushPromises();
  expect(wrapper.get(badge).text()).toBe('Needs attention');
});

it('remembers a collapsed sidebar and keeps its labels for screen readers', async () => {
  setWide(true);
  const { wrapper } = await open('/films/add');
  expect(wrapper.get('[aria-current="page"]').text()).toBe('Films');
  await wrapper.get('button[aria-expanded]').trigger('click');
  expect(wrapper.get('[href="/queue"] .sr-only').text()).toBe('Queue');
  expect(localStorage.getItem('arrhub.sidebar-collapsed')).toBe('true');
});

it('has the main screens in the bottom bar and the rest under More', async () => {
  setWide(false);
  const { wrapper, router } = await open('/films');
  const bar = wrapper.findAll('nav a').map((link) => link.attributes('href'));
  expect(bar).toEqual(['/films', '/tv', '/discover', '/queue']);
  // What waits under More is counted on its button too.
  expect(wrapper.get('nav button').text()).toBe('More 3');
  await wrapper.get('nav button').trigger('click');
  await flushPromises();
  const sheet = document.querySelector('[role="dialog"]');
  const links = [...(sheet?.querySelectorAll('a') ?? [])];
  expect(links.map((link) => link.textContent)).toEqual([
    'Music',
    'Games',
    'Requests',
    'Search',
    'Calendar',
    'Needs attention3',
    'AI chat',
    'Health',
    'Feedback',
    'Settings',
  ]);
  links[4]?.click();
  await vi.waitFor(() => {
    expect(router.currentRoute.value.path).toBe('/calendar');
  });
  expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
});

it('closes the event stream on the sign-in screen', async () => {
  setWide(true);
  const { wrapper, router } = await open('/films');
  stop.mockClear();
  await router.push({ name: 'sign-in' });
  await flushPromises();
  expect(stop).toHaveBeenCalledOnce();
  expect(wrapper.find('nav').exists()).toBe(false);
});
