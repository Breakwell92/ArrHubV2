<script setup lang="ts">
import type { CalendarEntry } from '@arrhub/contracts';
import { ChevronDownIcon, ChevronUpIcon } from '@lucide/vue';
import { computed, nextTick, onMounted, useTemplateRef } from 'vue';
import { Button } from '@/components/ui/button';
import CalendarEntryLink from './CalendarEntryLink.vue';
import { type Day, dayHeading, daysBetween, fullDate, shortDate } from './dates';
import { entryKey } from './entries';

/**
 * Days with something on, oldest first, with today always there. It opens scrolled to today, so
 * recent days sit above and the next ones below.
 */
const props = defineProps<{
  byDay: ReadonlyMap<Day, CalendarEntry[]>;
  today: Day;
  posters: ReadonlyMap<string, string | undefined>;
}>();
const emit = defineEmits<{ earlier: []; later: [] }>();

const days = computed(() =>
  [...new Set([...props.byDay.keys(), props.today])].sort().map((day) => ({
    day,
    heading: dayHeading(day, props.today),
    // Today and tomorrow still need the date beside their name.
    date: Math.abs(daysBetween(props.today, day)) <= 1 ? shortDate(day) : undefined,
    entries: props.byDay.get(day) ?? [],
  })),
);

const list = useTemplateRef<HTMLElement>('list');
onMounted(async () => {
  await nextTick();
  const today = list.value?.querySelector<HTMLElement>('[data-today]');
  // jsdom has no scrolling.
  if (today && 'scrollIntoView' in today) today.scrollIntoView({ block: 'start' });
});
</script>

<template>
  <div class="flex w-full max-w-3xl flex-col gap-4">
    <Button variant="outline" class="self-center" @click="emit('earlier')">
      <ChevronUpIcon data-icon="inline-start" />
      Show earlier
    </Button>

    <div ref="list" class="flex flex-col gap-5">
      <section
        v-for="{ day, heading, date, entries } in days"
        :key="day"
        :data-day="day"
        :data-today="day === today ? '' : undefined"
        :aria-label="fullDate(day)"
        class="flex scroll-mt-4 flex-col gap-1"
      >
        <h2 class="flex items-baseline gap-2 px-2 text-sm font-bold">
          <span :class="day === today ? 'text-brand' : ''">{{ heading }}</span>
          <span v-if="date" class="font-normal text-muted-foreground">{{ date }}</span>
        </h2>
        <ul v-if="entries.length > 0" class="flex flex-col">
          <li v-for="entry in entries" :key="entryKey(entry)">
            <CalendarEntryLink :entry :poster-url="posters.get(entry.titleId)" />
          </li>
        </ul>
        <p v-else class="px-2 py-2 text-sm text-muted-foreground">Nothing comes out today.</p>
      </section>
    </div>

    <Button variant="outline" class="self-center" @click="emit('later')">
      <ChevronDownIcon data-icon="inline-start" />
      Show later
    </Button>
  </div>
</template>
