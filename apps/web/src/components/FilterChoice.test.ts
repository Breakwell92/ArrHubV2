import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FilterChoice from './FilterChoice.vue';
import type { FilterOption } from './filter-choice';

type Kind = 'film' | 'series';
const options: FilterOption<Kind>[] = [
  { value: 'film', label: 'Films', description: 'Feature films' },
  { value: 'series', label: 'Series' },
];

beforeEach(() => {
  // jsdom has no layout, and the open dropdown scrolls to the chosen option.
  Element.prototype.scrollIntoView = vi.fn();
});

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.innerHTML = '';
});

const render = (modelValue?: Kind) => {
  const wrapper = mount(FilterChoice<Kind>, {
    props: { label: 'Media type', allLabel: 'All types', options, modelValue },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  return wrapper;
};

const pills = (wrapper: ReturnType<typeof render>) =>
  wrapper.get('[role="group"][aria-label="Media type"]');
const dropdown = (wrapper: ReturnType<typeof render>) =>
  wrapper.get('[role="combobox"][aria-label="Media type"]');

/** Opens the dropdown and picks a choice, as a tap would. */
const choose = async (wrapper: ReturnType<typeof render>, text: string) => {
  await dropdown(wrapper).trigger('pointerdown', {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  await flushPromises();
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (each) => each.textContent.trim() === text,
  );
  if (!option) throw new Error(`no option ${text}`);
  option.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' }));
  await flushPromises();
};

it('renders the pills for wide screens and a dropdown for phones, with the same label', () => {
  const wrapper = render();
  expect(pills(wrapper).classes()).toEqual(expect.arrayContaining(['hidden', 'md:flex']));
  expect(dropdown(wrapper).classes()).toContain('md:hidden');
  expect(
    pills(wrapper)
      .findAll('button')
      .map((pill) => pill.text()),
  ).toEqual(['Films', 'Series']);
  expect(pills(wrapper).get('[value="film"]').attributes('title')).toBe('Feature films');
});

it('shows the current choice on the pills and in the dropdown', () => {
  const wrapper = render('series');
  expect(pills(wrapper).get('[aria-pressed="true"]').text()).toBe('Series');
  expect(dropdown(wrapper).text()).toBe('Series');
});

it('shows the choice for no filter in the dropdown', () => {
  expect(dropdown(render()).text()).toBe('All types');
});

it('picks and clears a filter from the pills', async () => {
  const wrapper = render();
  await pills(wrapper).get('[value="film"]').trigger('click');
  expect(wrapper.emitted('update:modelValue')).toEqual([['film']]);

  await wrapper.setProps({ modelValue: 'film' });
  await pills(wrapper).get('[value="film"]').trigger('click');
  expect(wrapper.emitted('update:modelValue')?.[1]).toEqual([undefined]);
});

it('picks and clears a filter from the dropdown', async () => {
  const wrapper = render();
  await choose(wrapper, 'Series');
  expect(wrapper.emitted('update:modelValue')).toEqual([['series']]);

  await wrapper.setProps({ modelValue: 'series' });
  await choose(wrapper, 'All types');
  expect(wrapper.emitted('update:modelValue')?.[1]).toEqual([undefined]);
});
