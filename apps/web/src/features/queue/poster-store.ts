import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import { api } from '@/api';

/** The largest page the server gives. */
const pageSize = 200;
/** Enough for a big library. A title past this shows a plain tile. */
const maxPages = 10;

/**
 * Posters for titles named only by id, as downloads and history are. The library list has them, so
 * it is read newest first until every title asked for is found, and not again for the same title.
 */
export const usePosterStore = defineStore('title-posters', () => {
  /** A title's poster address, or undefined when it has none or isn't in the library. */
  const posters = shallowRef<ReadonlyMap<string, string | undefined>>(new Map());
  const wanted = new Set<string>();
  let running: Promise<void> | undefined;

  const load = async () => {
    const found = new Map(posters.value);
    try {
      for (let page = 1; page <= maxPages && wanted.size > 0; page += 1) {
        const { items, total } = await api.library.list({
          query: { page, pageSize, sort: '-createdAt' },
        });
        for (const title of items) {
          found.set(title.id, title.posterUrl);
          wanted.delete(title.id);
        }
        posters.value = new Map(found);
        if (page * pageSize >= total) break;
      }
    } catch {
      // Posters are only decoration. Asking again for a title tries again.
      wanted.clear();
      return;
    }
    for (const id of wanted) found.set(id, undefined);
    wanted.clear();
    posters.value = found;
  };

  const run = async (): Promise<void> => {
    if (running) return running;
    running = load().finally(() => {
      running = undefined;
    });
    await running;
    // Titles asked for while it ran.
    if (wanted.size > 0) await run();
  };

  /** Looks up the posters of these titles, unless it already has. */
  const want = (titleIds: Iterable<string>) => {
    for (const id of titleIds) if (!posters.value.has(id)) wanted.add(id);
    if (wanted.size > 0) void run();
  };

  return { posters, want };
});
