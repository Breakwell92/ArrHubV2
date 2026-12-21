import type { CalendarEntry } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import type { Day } from './dates';

/** The most the server sends at once. A busy month of anime can need more than one page. */
const pageSize = 200;

export interface CalendarRange {
  from: Day;
  to: Day;
}

export interface CalendarPage extends CalendarRange {
  items: CalendarEntry[];
}

/** Episodes and film releases between two days, both included, oldest first. */
export const useCalendarStore = defineStore('calendar', () => {
  const range = shallowRef<CalendarRange>();

  const resource = useResource(
    async (signal): Promise<CalendarPage> => {
      const wanted = range.value;
      if (!wanted) return { from: '', to: '', items: [] };
      const items: CalendarEntry[] = [];
      for (let page = 1; ; page += 1) {
        const answer = await api.calendar.list({
          query: { ...wanted, page, pageSize, sort: 'date' },
          signal,
        });
        items.push(...answer.items);
        if (answer.items.length === 0 || items.length >= answer.total) break;
      }
      return { ...wanted, items };
    },
    // A file arriving turns missing into downloaded.
    { refetchOn: ['import_done'] },
  );

  /** Loads another range. What is on screen stays until the answer comes. */
  const setRange = (next: CalendarRange) => {
    if (range.value?.from === next.from && range.value.to === next.to) return;
    range.value = next;
    void resource.refresh();
  };

  return { ...resource, range, setRange };
});
