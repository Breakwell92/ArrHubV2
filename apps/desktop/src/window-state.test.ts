import { describe, expect, it } from 'vitest';
import { captureBounds, defaultSize, minimumSize, restoreBounds } from './window-state.js';

const screen = { x: 0, y: 0, width: 1920, height: 1040 };
const second = { x: 1920, y: 0, width: 2560, height: 1400 };

describe('restoreBounds', () => {
  it('opens at the default size, centred, the first time', () => {
    expect(restoreBounds(undefined, [screen])).toEqual({ ...defaultSize, maximized: false });
  });

  it('keeps a saved place that is on a screen', () => {
    const saved = { x: 2000, y: 100, width: 1000, height: 800, maximized: true };
    expect(restoreBounds(saved, [screen, second])).toEqual(saved);
  });

  it('drops a place on a screen that is gone', () => {
    const saved = { x: 2000, y: 100, width: 1000, height: 800, maximized: false };
    expect(restoreBounds(saved, [screen])).toEqual({ width: 1000, height: 800, maximized: false });
  });

  it('drops a place with only a sliver on screen', () => {
    const saved = { x: 1880, y: 100, width: 1000, height: 800, maximized: false };
    expect(restoreBounds(saved, [screen]).x).toBeUndefined();
  });

  it('fits the size between the minimum and the largest screen', () => {
    expect(restoreBounds({ width: 100, height: 100, maximized: false }, [screen])).toMatchObject(
      minimumSize,
    );
    expect(restoreBounds({ width: 5000, height: 3000, maximized: false }, [screen])).toMatchObject({
      width: 1920,
      height: 1040,
    });
  });
});

describe('captureBounds', () => {
  it('saves the normal size and whether it was maximised', () => {
    expect(captureBounds({ x: 1, y: 2, width: 3, height: 4 }, true)).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      maximized: true,
    });
  });
});
