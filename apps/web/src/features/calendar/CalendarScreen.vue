<script setup lang="ts">
import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon, RotateCwIcon } from '@lucide/vue';
import { useIntervalFn, useMediaQuery } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { type LocationQuery, useRoute, useRouter } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { usePosterStore } from '@/features/queue/poster-store';
import ScreenPage from '@/layouts/ScreenPage.vue';
import AgendaView from './AgendaView.vue';
import { type CalendarRange, useCalendarStore } from './calendar-store';
import {
  addDays,
  addMonths,
  type Day,
  isDay,
  localeWeekStart,
  localToday,
  monthGrid,
  monthLabel,
  rangeLabel,
  startOfMonth,
  weekOf,
} from './dates';
import { groupByDay } from './entries';
import MonthView from './MonthView.vue';
import WeekView from './WeekView.vue';

/**
 * Episodes and film releases by day. A phone shows the agenda, a list of days. A wider screen
 * chooses the agenda, a week or a month, kept in the address as `?view=` and `?date=`.
 */
const views = ['agenda', 'week', 'month'] as const;
type View = (typeof views)[number];
const viewLabels: Record<View, string> = { agenda: 'Agenda', week: 'Week', month: 'Month' };

/** How far the agenda reaches at first, and how much further each button takes it. */
const agendaBack = 14;
const agendaAhead = 28;

const route = useRoute();
const router = useRouter();
const store = useCalendarStore();
const posters = usePosterStore();
const wide = useMediaQuery('(min-width: 768px)');
const weekStart = localeWeekStart();

// Today moves on at midnight, in the browser's time zone.
const today = shallowRef(localToday());
useIntervalFn(() => {
  today.value = localToday();
}, 60_000);

const first = (value: LocationQuery[string] | undefined) =>
  Array.isArray(value) ? value[0] : value;
const chosenView = computed(() => views.find((view) => view === first(route.query['view'])));
const view = computed<View>(() => (wide.value ? (chosenView.value ?? 'week') : 'agenda'));
const anchor = computed<Day>(() => {
  const date = first(route.query['date']);
  return isDay(date) ? date : today.value;
});

const back = shallowRef(agendaBack);
const ahead = shallowRef(agendaAhead);

const week = computed(() => weekOf(anchor.value, weekStart));
const weeks = computed(() => monthGrid(anchor.value, weekStart));

const range = computed((): CalendarRange => {
  if (view.value === 'week')
    return { from: week.value[0] ?? anchor.value, to: week.value[6] ?? anchor.value };
  if (view.value === 'month') {
    const days = weeks.value.flat();
    return { from: days[0] ?? anchor.value, to: days.at(-1) ?? anchor.value };
  }
  return { from: addDays(today.value, -back.value), to: addDays(today.value, ahead.value) };
});

store.range = range.value;
store.keepFresh();
watch(range, (next) => {
  // Leaving the screen empties the query, which is no reason to load again.
  if (route.name === 'calendar') store.setRange(next);
});

const byDay = computed(() => groupByDay(store.data?.items ?? []));
watch(
  () => (view.value === 'agenda' ? store.data?.items : undefined),
  (items) => {
    if (items) posters.want(items.map((entry) => entry.titleId));
  },
  { immediate: true },
);

const go = (next: { view?: View | undefined; date?: Day | undefined }) => {
  const query: Record<string, string> = {};
  const nextView = 'view' in next ? next.view : chosenView.value;
  const nextDate = 'date' in next ? next.date : first(route.query['date']);
  if (nextView) query['view'] = nextView;
  if (nextDate && isDay(nextDate) && nextDate !== today.value) query['date'] = nextDate;
  void router.replace({ query });
};

const step = (direction: 1 | -1) => {
  go({
    date:
      view.value === 'month'
        ? addMonths(startOfMonth(anchor.value), direction)
        : addDays(anchor.value, 7 * direction),
  });
};

const period = computed(() => {
  if (view.value === 'month') return monthLabel(anchor.value);
  return rangeLabel(range.value.from, range.value.to);
});
const showsToday = computed(() => today.value >= range.value.from && today.value <= range.value.to);

const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';
</script>

<template>
  <ScreenPage title="Calendar">
    <template v-if="wide" #actions>
      <ToggleGroup
        type="single"
        variant="outline"
        :spacing="2"
        aria-label="View"
        :model-value="view"
        @update:model-value="go({ view: views.find((each) => each === $event) })"
      >
        <ToggleGroupItem v-for="each in views" :key="each" :value="each" :class="chipClass">
          {{ viewLabels[each] }}
        </ToggleGroupItem>
      </ToggleGroup>
    </template>

    <div v-if="view !== 'agenda'" class="flex flex-wrap items-center gap-2">
      <Button variant="outline" :disabled="showsToday" @click="go({ date: undefined })">
        Today
      </Button>
      <Button
        variant="outline"
        size="icon"
        :aria-label="view === 'month' ? 'Previous month' : 'Previous week'"
        @click="step(-1)"
      >
        <ChevronLeftIcon />
      </Button>
      <Button
        variant="outline"
        size="icon"
        :aria-label="view === 'month' ? 'Next month' : 'Next week'"
        @click="step(1)"
      >
        <ChevronRightIcon />
      </Button>
      <h2 class="ml-1 text-lg font-bold" aria-live="polite" data-testid="period">{{ period }}</h2>
    </div>

    <Alert v-if="store.error !== undefined && store.data" variant="destructive">
      <AlertTitle>Couldn't refresh the calendar</AlertTitle>
      <AlertDescription>What you see may be out of date.</AlertDescription>
    </Alert>

    <div
      v-if="store.state === 'loading'"
      class="flex flex-col gap-3"
      aria-busy="true"
      aria-label="Loading the calendar"
    >
      <Skeleton v-for="index in 4" :key="index" class="h-16 w-full rounded-xl" />
    </div>

    <Empty v-else-if="store.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><CalendarDaysIcon /></EmptyMedia>
        <EmptyTitle>The calendar didn't load</EmptyTitle>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="store.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </EmptyContent>
    </Empty>

    <div v-else :aria-busy="store.loading">
      <AgendaView
        v-if="view === 'agenda'"
        :by-day="byDay"
        :today
        :posters="posters.posters"
        @earlier="back += agendaBack"
        @later="ahead += agendaAhead"
      />
      <WeekView v-else-if="view === 'week'" :days="week" :by-day="byDay" :today />
      <MonthView
        v-else
        :weeks
        :month="anchor"
        :by-day="byDay"
        :today
        @show-day="go({ view: 'week', date: $event })"
      />
    </div>
  </ScreenPage>
</template>
