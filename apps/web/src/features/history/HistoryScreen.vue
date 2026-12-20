<script setup lang="ts">
import { DownloadIcon, HistoryIcon, RotateCwIcon, SearchXIcon, XIcon } from '@lucide/vue';
import { useIntervalFn, useMediaQuery } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router';
import { useServerEvent } from '@/api/live-events';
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
import HistoryCards from './HistoryCards.vue';
import { type HistoryFilter, historyFilterKeys, historyFilters } from './history-filters';
import { useHistoryStore } from './history-store';
import HistoryTable from './HistoryTable.vue';
import { toHistoryRow } from './rows';

/** What happened to downloads lately, and why. The filter lives in the address as `?type=`. */
const route = useRoute();
const router = useRouter();
const store = useHistoryStore();
const posters = usePosterStore();
const wide = useMediaQuery('(min-width: 1024px)');
// "5 min ago" moves on by itself.
const nowMs = shallowRef(Date.now());
useIntervalFn(() => {
  nowMs.value = Date.now();
}, 30_000);

const oneOf = (value: unknown): HistoryFilter | undefined =>
  historyFilterKeys.find((key) => key === value);
const fromQuery = (query: LocationQuery) =>
  oneOf(Array.isArray(query['type']) ? query['type'][0] : query['type']);

const filter = computed(() => fromQuery(route.query));
store.filter = filter.value;
store.keepFresh();
watch(filter, (next) => {
  // Leaving the screen empties the query too, which is no reason to load again.
  if (route.name !== 'history') return;
  if (next !== store.filter) store.setFilter(next);
});

const change = (next: HistoryFilter | undefined) => {
  void router.replace({ query: next ? { type: next } : {} });
};

// Removing a download with a blocklist adds an entry, and only its leaving the queue says so.
useServerEvent('queue_progress', ({ removed }) => {
  if (removed.length > 0) void store.refresh();
});

const items = computed(() => store.data?.items ?? []);
const total = computed(() => store.data?.total ?? 0);
watch(
  items,
  (next) => {
    posters.want(next.map((entry) => entry.titleId));
  },
  { immediate: true },
);
const rows = computed(() =>
  items.value.map((entry) => toHistoryRow(entry, posters.posters.get(entry.titleId))),
);

const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';
</script>

<template>
  <ScreenPage title="History">
    <template #actions>
      <Button variant="outline" as-child>
        <RouterLink to="/queue">
          <DownloadIcon data-icon="inline-start" />
          Queue
        </RouterLink>
      </Button>
    </template>

    <ToggleGroup
      type="single"
      variant="outline"
      :spacing="2"
      class="flex-wrap"
      aria-label="Show"
      :model-value="filter ?? 'all'"
      @update:model-value="change(oneOf($event))"
    >
      <ToggleGroupItem value="all" :class="chipClass">All</ToggleGroupItem>
      <ToggleGroupItem v-for="key in historyFilterKeys" :key :value="key" :class="chipClass">
        {{ historyFilters[key].label }}
      </ToggleGroupItem>
    </ToggleGroup>

    <Alert v-if="store.error !== undefined && store.data" variant="destructive">
      <AlertTitle>Couldn't refresh the history</AlertTitle>
      <AlertDescription>What you see may be out of date.</AlertDescription>
    </Alert>

    <div
      v-if="store.state === 'loading'"
      class="flex flex-col gap-3"
      aria-busy="true"
      aria-label="Loading the history"
    >
      <Skeleton v-for="index in 5" :key="index" class="h-24 w-full rounded-xl lg:h-12" />
    </div>

    <Empty v-else-if="store.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><HistoryIcon /></EmptyMedia>
        <EmptyTitle>The history didn't load</EmptyTitle>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="store.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="store.state === 'empty' && filter">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <EmptyTitle>Nothing {{ historyFilters[filter].label.toLowerCase() }}</EmptyTitle>
        <EmptyDescription>Nothing like that has happened lately.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="change(undefined)">
          <XIcon data-icon="inline-start" />
          Show everything
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="store.state === 'empty'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><HistoryIcon /></EmptyMedia>
        <EmptyTitle>Nothing has happened yet</EmptyTitle>
        <EmptyDescription>Grabs, imports and failures show here, with the reason.</EmptyDescription>
      </EmptyHeader>
    </Empty>

    <template v-else>
      <div v-if="wide" class="rounded-xl bg-card px-2 ring-1 ring-foreground/10">
        <HistoryTable :rows :now="nowMs" />
      </div>
      <HistoryCards v-else :rows :now="nowMs" />
      <div v-if="items.length < total" class="flex justify-center">
        <Button variant="outline" :disabled="store.loading" @click="store.showMore()">
          Show more
        </Button>
      </div>
    </template>
  </ScreenPage>
</template>
