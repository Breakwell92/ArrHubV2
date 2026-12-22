import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, useTemplateRef } from 'vue';
import { usePosterSize } from './use-poster-size';

const Posters = defineComponent({
  setup() {
    const { gridStyle, pinch } = usePosterSize(useTemplateRef<HTMLElement>('grid'));
    return () =>
      h(
        'div',
        {
          onTouchstart: pinch.touchstart,
          onTouchmove: pinch.touchmove,
          onTouchend: pinch.touchend,
        },
        h('ul', { ref: 'grid', style: gridStyle.value }, h('li')),
      );
  },
});

const setWidth = (width: number) => {
  window.innerWidth = width;
};

beforeEach(() => {
  localStorage.clear();
  setWidth(390);
});
afterEach(() => {
  setWidth(1024);
});

const open = (shown: number) => {
  const wrapper = mount(Posters);
  // jsdom lays nothing out, so this stands in for the grid's own columns.
  const gridTemplateColumns = Array.from({ length: shown }, () => '80px').join(' ');
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    gridTemplateColumns,
  } as CSSStyleDeclaration);

  const touch = async (type: string, ...at: number[]) => {
    const target = wrapper.get('li').element;
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      touches: at.map((clientY) => ({ clientX: 0, clientY, target })),
    });
    target.dispatchEvent(event);
    await nextTick();
    return event;
  };
  const style = () => wrapper.get('ul').attributes('style');
  return { touch, style, wrapper };
};
const columns = (count: number) =>
  `grid-template-columns: repeat(${String(count)}, minmax(0px, 1fr));`;

it('leaves the grid alone until it is pinched', () => {
  expect(open(4).style()).toBeUndefined();
});

it('shows fewer, bigger posters as the fingers spread, and more as they close', async () => {
  const { touch, style } = open(4);
  await touch('touchstart', 0, 100);
  await touch('touchmove', 0, 120);
  expect(style()).toBeUndefined();
  expect((await touch('touchmove', 0, 130)).defaultPrevented).toBe(true);
  expect(style()).toBe(columns(3));
  await touch('touchmove', 0, 170);
  expect(style()).toBe(columns(2));
  await touch('touchmove', 0, 400);
  expect(style()).toBe(columns(2));
  await touch('touchmove', 0, 300);
  expect(style()).toBe(columns(3));
  for (const apart of [200, 150, 100, 60]) await touch('touchmove', 0, apart);
  expect(style()).toBe(columns(5));
});

it('leaves one finger to scroll', async () => {
  const { touch, style } = open(4);
  await touch('touchstart', 0);
  expect((await touch('touchmove', 300)).defaultPrevented).toBe(false);
  expect(style()).toBeUndefined();
});

it('keeps the size for next time, with more to a row on a wider screen', async () => {
  const first = open(4);
  await first.touch('touchstart', 0, 100);
  await first.touch('touchmove', 0, 130);
  first.wrapper.unmount();

  expect(open(4).style()).toBe(columns(3));
  setWidth(840);
  expect(open(5).style()).toBe(columns(6));
});

it('keeps the poster under a finger where it was', async () => {
  const { touch, wrapper } = open(4);
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
  vi.spyOn(wrapper.get('li').element, 'getBoundingClientRect')
    .mockReturnValueOnce({ top: 200 } as DOMRect)
    .mockReturnValue({ top: 650 } as DOMRect);
  await touch('touchstart', 0, 100);
  await touch('touchmove', 0, 130);
  await nextTick();
  expect(scrollBy).toHaveBeenCalledWith(0, 450);
});
