import type { MetadataResult } from '@arrhub/contracts';
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import DiscoverRow from './DiscoverRow.vue';

const items: MetadataResult[] = [
  { mediaType: 'film', title: 'Arrival', year: 2016, externalIds: { tmdb: '329865' } },
  { mediaType: 'film', title: 'Sinners', year: 2025, externalIds: { tmdb: '1233413' } },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

it('puts its cards in once it comes near the screen', async () => {
  let notify: ((entries: Partial<IntersectionObserverEntry>[]) => void) | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        notify = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  const router = createRouter({ history: createMemoryHistory(), routes: [] });
  const wrapper = mount(DiscoverRow, {
    props: { heading: 'Trending', items },
    global: { plugins: [createPinia(), router] },
  });
  await nextTick();
  expect(wrapper.findAll('[data-card]')).toHaveLength(0);
  expect(wrapper.get('ul').attributes('aria-busy')).toBe('true');

  notify?.([{ isIntersecting: true }]);
  await nextTick();
  expect(wrapper.findAll('[data-card]').map((card) => card.text())).toEqual([
    expect.stringContaining('Arrival'),
    expect.stringContaining('Sinners'),
  ]);
  expect(wrapper.get('ul').attributes('aria-busy')).toBeUndefined();
  expect(disconnect).toHaveBeenCalled();
});
