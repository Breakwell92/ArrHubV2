// The window opens where it was last left, unless that place is no longer on any screen.
import type { WindowBounds } from './settings.js';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const defaultSize = { width: 1280, height: 820 };
export const minimumSize = { width: 400, height: 500 };

/** How much of the window must be on a screen for the saved place to be kept. */
const visibleEnough = 100;

const overlap = (a: Rect, b: Rect) => {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? { width, height } : undefined;
};

/**
 * Where to open the window. `workAreas` are the screens' usable areas. Without a position the
 * window is centred by Electron.
 */
export const restoreBounds = (saved: WindowBounds | undefined, workAreas: Rect[]): WindowBounds => {
  const largest = workAreas.reduce<Rect | undefined>(
    (best, area) => (!best || area.width * area.height > best.width * best.height ? area : best),
    undefined,
  );
  const fit = (size: number, minimum: number, limit: number | undefined) =>
    Math.round(Math.max(minimum, limit === undefined ? size : Math.min(size, limit)));
  const width = fit(saved?.width ?? defaultSize.width, minimumSize.width, largest?.width);
  const height = fit(saved?.height ?? defaultSize.height, minimumSize.height, largest?.height);
  const bounds: WindowBounds = { width, height, maximized: saved?.maximized ?? false };
  if (saved?.x === undefined || saved.y === undefined) return bounds;
  const placed = { x: saved.x, y: saved.y, width, height };
  const onScreen = workAreas.some((area) => {
    const shared = overlap(placed, area);
    return shared && shared.width >= visibleEnough && shared.height >= visibleEnough;
  });
  if (onScreen) {
    bounds.x = Math.round(saved.x);
    bounds.y = Math.round(saved.y);
  }
  return bounds;
};

/** What to save. `normal` is the window's size when not maximised, so un-maximising restores it. */
export const captureBounds = (normal: Rect, maximized: boolean): WindowBounds => ({
  x: normal.x,
  y: normal.y,
  width: normal.width,
  height: normal.height,
  maximized,
});
