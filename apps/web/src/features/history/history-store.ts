import type { HistoryEntry } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import { type HistoryFilter, historyFilters } from './history-filters';

/** How many entries one request asks for, and how many more "Show more" adds. */
export const pageSize = 50;

/** What happened, newest first, for one filter or all. */
export const useHistoryStore = defineStore('history', () => {
  const filter = shallowRef<HistoryFilter>();
  const pages = shallowRef(1);

  const resource = useResource(
    async (signal) => {
      const type = filter.value && [...historyFilters[filter.value].types];
      const answers = await Promise.all(
        Array.from({ length: pages.value }, (_, index) =>
          api.history.list({
            query: { page: index + 1, pageSize, ...(type && { type }) },
            signal,
          }),
        ),
      );
      const items: HistoryEntry[] = answers.flatMap((answer) => answer.items);
      return { items, total: answers[0]?.total ?? 0 };
    },
    {
      // Each of these adds an entry. Removing with a blocklist does too, which the screen watches.
      refetchOn: ['grab', 'import_done', 'language_check'],
      isEmpty: ({ items }) => items.length === 0,
    },
  );

  /** Loads again for another filter, from the first page. */
  const setFilter = (next: HistoryFilter | undefined) => {
    filter.value = next;
    pages.value = 1;
    void resource.refresh();
  };

  const showMore = () => {
    pages.value += 1;
    void resource.refresh();
  };

  return { ...resource, filter, setFilter, showMore };
});
