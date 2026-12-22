import { StorageSerializers, useLocalStorage, useWindowSize } from '@vueuse/core';
import { computed, nextTick, type ShallowRef } from 'vue';

const fewest = 2;
const most = 5;
/** The width of a large phone. A wider screen gets more posters to a row, not bigger ones. */
const phoneWidth = 420;

const clamp = (columns: number) => Math.min(most, Math.max(fewest, Math.round(columns)));

const spread = ([one, two]: TouchList) =>
  one && two ? Math.hypot(one.clientX - two.clientX, one.clientY - two.clientY) : 0;

/**
 * Pinching the posters changes how many fit in a row, as in v1. The choice is how many a phone
 * shows, is kept on this device, and is shared by every section. Until the first pinch, the grid
 * keeps its own layout and `gridStyle` is undefined.
 */
export const usePosterSize = (grid: Readonly<ShallowRef<HTMLElement | null>>) => {
  const saved = useLocalStorage<number | null>('library-columns', null, {
    serializer: StorageSerializers.number,
  });
  const { width } = useWindowSize();

  const gridStyle = computed(() => {
    if (!saved.value) return undefined;
    const chosen = clamp(saved.value);
    const columns = Math.max(chosen, Math.round((width.value * chosen) / phoneWidth));
    return { gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))` };
  });

  /** The choice that comes closest to what the grid shows by itself. */
  const current = () => {
    if (saved.value) return clamp(saved.value);
    const shown = grid.value
      ? getComputedStyle(grid.value).gridTemplateColumns.split(' ').length
      : fewest;
    return clamp((shown * phoneWidth) / Math.max(width.value, phoneWidth));
  };

  /** How far apart the fingers were at the last change, or 0 when nobody is pinching. */
  let from = 0;

  const onTouchstart = (event: TouchEvent) => {
    from = event.touches.length === 2 ? spread(event.touches) : 0;
  };

  const onTouchmove = async (event: TouchEvent) => {
    if (from === 0 || event.touches.length !== 2) return;
    // Two fingers resize the posters, and don't scroll or zoom the page as well.
    if (event.cancelable) event.preventDefault();

    const now = spread(event.touches);
    const scale = now / from;
    if (scale > 0.8 && scale < 1.25) return;
    from = now;
    const before = current();
    const next = clamp(before + (scale > 1 ? -1 : 1));
    if (next === before) return;

    // The poster under a finger stays there, or a long library would jump somewhere else.
    const held = (event.touches[0]?.target as Element | undefined)?.closest('li');
    const top = held?.getBoundingClientRect().top ?? 0;
    saved.value = next;
    await nextTick();
    if (held) window.scrollBy(0, held.getBoundingClientRect().top - top);
  };

  const onTouchend = () => {
    from = 0;
  };

  return {
    gridStyle,
    pinch: {
      touchstart: onTouchstart,
      touchmove: onTouchmove,
      touchend: onTouchend,
      touchcancel: onTouchend,
    },
  };
};
