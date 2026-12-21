<script setup lang="ts">
import type { CalendarEntry } from '@arrhub/contracts';
import { computed } from 'vue';
import CalendarEntryLink from './CalendarEntryLink.vue';
import { type Day, fullDate, sameMonth, toDate, weekdayName } from './dates';
import { entryKey } from './entries';

/** How many entries a day's cell shows before "more". */
const shown = 3;

/** A month as a table of weeks. A busy day shows a few entries and opens its week for the rest. */
const props = defineProps<{
  weeks: Day[][];
  month: Day;
  byDay: ReadonlyMap<Day, CalendarEntry[]>;
  today: Day;
}>();
const emit = defineEmits<{ showDay: [day: Day] }>();

const rows = computed(() =>
  props.weeks.map((week) =>
    week.map((day) => {
      const entries = props.byDay.get(day) ?? [];
      return { day, entries: entries.slice(0, shown), more: entries.length - shown };
    }),
  ),
);
</script>

<template>
  <table class="w-full table-fixed border-separate border-spacing-1" aria-label="Month">
    <thead>
      <tr>
        <th
          v-for="day in weeks[0]"
          :key="day"
          scope="col"
          class="pb-1 text-xs font-normal text-muted-foreground uppercase"
        >
          <abbr :title="weekdayName(day, 'long')" class="no-underline">{{ weekdayName(day) }}</abbr>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(week, index) in rows" :key="index">
        <td
          v-for="{ day, entries, more } in week"
          :key="day"
          :data-day="day"
          :aria-current="day === today ? 'date' : undefined"
          class="h-28 rounded-lg p-1 align-top"
          :class="[
            day === today ? 'bg-primary/8 ring-1 ring-brand/40' : 'bg-secondary/40',
            !sameMonth(day, month) && 'opacity-60',
          ]"
        >
          <div class="flex min-w-0 flex-col gap-0.5">
            <span
              class="flex size-6 items-center justify-center self-end rounded-full text-xs font-medium"
              :class="day === today && 'bg-primary text-primary-foreground'"
              :aria-label="fullDate(day)"
            >
              {{ toDate(day).getDate() }}
            </span>
            <CalendarEntryLink
              v-for="entry in entries"
              :key="entryKey(entry)"
              :entry
              variant="chip"
            />
            <button
              v-if="more > 0"
              type="button"
              :aria-label="`${String(more)} more on ${fullDate(day)}`"
              class="rounded-sm px-1 py-0.5 text-left text-xs text-brand outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
              @click="emit('showDay', day)"
            >
              {{ more }} more
            </button>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</template>
