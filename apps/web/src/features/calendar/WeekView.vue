<script setup lang="ts">
import type { CalendarEntry } from '@arrhub/contracts';
import CalendarEntryLink from './CalendarEntryLink.vue';
import { type Day, fullDate, toDate, weekdayName } from './dates';
import { entryKey } from './entries';

/** Seven columns, one a day, each listing what comes out that day. */
defineProps<{
  days: Day[];
  byDay: ReadonlyMap<Day, CalendarEntry[]>;
  today: Day;
}>();
</script>

<template>
  <ol class="grid grid-cols-7 gap-2" aria-label="Week">
    <li
      v-for="day in days"
      :key="day"
      :data-day="day"
      :aria-current="day === today ? 'date' : undefined"
      class="flex min-h-64 min-w-0 flex-col gap-2 rounded-xl p-1.5"
      :class="day === today ? 'bg-primary/8 ring-1 ring-brand/40' : 'bg-secondary/40'"
    >
      <h2 class="flex flex-col items-center gap-0.5 py-1" :aria-label="fullDate(day)">
        <span class="text-xs text-muted-foreground uppercase">{{ weekdayName(day) }}</span>
        <span
          class="flex size-8 items-center justify-center rounded-full text-lg font-bold"
          :class="day === today && 'bg-primary text-primary-foreground'"
        >
          {{ toDate(day).getDate() }}
        </span>
      </h2>
      <ul class="flex flex-col gap-1.5">
        <li v-for="entry in byDay.get(day) ?? []" :key="entryKey(entry)">
          <CalendarEntryLink :entry variant="card" />
        </li>
      </ul>
    </li>
  </ol>
</template>
