import { shallowReactive } from 'vue';
import { api } from '@/api';
import { useLibraryStore } from '@/features/library/library-store';

/*
 * Names for the title ids in tool results, from the app's own library data, for the cards only.
 * They are never sent to the chat: the server builds what the model sees.
 */

const names = shallowReactive(new Map<string, string | null>());
const asked = new Set<string>();

/** Forgets every name, for tests. */
export const forgetTitleNames = () => {
  names.clear();
  asked.clear();
};

/** A title's name, once known. Undefined while it loads, null if the library doesn't have it. */
export const useTitleNames = () => {
  const library = useLibraryStore();

  const lookUp = (titleId: string) => {
    if (asked.has(titleId)) return;
    asked.add(titleId);
    const listed = library.data?.items.find((title) => title.id === titleId);
    if (listed) {
      names.set(titleId, listed.title);
      return;
    }
    api.library
      .get({ params: { titleId } })
      .then((title) => names.set(titleId, title.title))
      .catch(() => names.set(titleId, null));
  };

  /** Looks up the names not asked for yet. Call it from a watcher, not while rendering. */
  const load = (titleIds: readonly string[]) => {
    for (const titleId of titleIds) lookUp(titleId);
  };

  const nameOf = (titleId: string): string | null | undefined => names.get(titleId);

  return { load, nameOf };
};
