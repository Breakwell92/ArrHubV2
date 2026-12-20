import { vi } from 'vitest';

// jsdom has no media queries. This one matches nothing, and a test can replace it.
vi.stubGlobal('matchMedia', (query: string) =>
  Object.assign(new EventTarget(), { matches: false, media: query }),
);
// The router scrolls to the top of a new screen, which jsdom only warns about.
vi.stubGlobal('scrollTo', () => undefined);
