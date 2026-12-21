<script setup lang="ts">
import type { TitleStatus } from '@arrhub/contracts';
import {
  LayoutGridIcon,
  LibraryIcon,
  ListIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
  SearchXIcon,
  XIcon,
} from '@lucide/vue';
import { useDebounceFn, useLocalStorage } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router';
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
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { type LibraryMediaType, libraryMediaTypes, statusDetails, titleStatuses } from './format';
import {
  defaultFilters,
  type LibraryFilters,
  type LibrarySort,
  librarySorts,
  useLibraryStore,
} from './library-store';
import RemovedNotice from './RemovedNotice.vue';
import TitleCard from './TitleCard.vue';
import TitleRow from './TitleRow.vue';

const route = useRoute();
const router = useRouter();
const store = useLibraryStore();

const first = (value: LocationQuery[string] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? undefined;
const oneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined =>
  options.find((option) => option === value);

/** The filters live in the address, so going back to the library keeps them. */
const fromQuery = (query: LocationQuery): LibraryFilters => ({
  search: first(query['q']) ?? '',
  mediaType: oneOf(libraryMediaTypes, first(query['type'])),
  status: oneOf(titleStatuses, first(query['status'])),
  sort:
    oneOf(
      librarySorts.map(({ value }) => value),
      first(query['sort']),
    ) ?? defaultFilters.sort,
});

const filters = computed(() => fromQuery(route.query));
store.filters = filters.value;
store.keepFresh();
watch(filters, (next, previous) => {
  // Leaving the screen empties the query too, which is no reason to load again.
  if (route.name !== 'library') return;
  if (JSON.stringify(next) !== JSON.stringify(previous)) store.setFilters(next);
});

const change = (patch: Partial<LibraryFilters>) => {
  const next = { ...filters.value, ...patch };
  void router.replace({
    query: {
      ...(next.search && { q: next.search }),
      ...(next.mediaType && { type: next.mediaType }),
      ...(next.status && { status: next.status }),
      ...(next.sort !== defaultFilters.sort && { sort: next.sort }),
    },
  });
};

const search = shallowRef(filters.value.search);
const searchSoon = useDebounceFn((value: string) => {
  change({ search: value });
}, 250);
watch(search, (value) => void searchSoon(value));
watch(
  () => filters.value.search,
  (value) => {
    search.value = value;
  },
);

const filtered = computed(
  () =>
    filters.value.search !== '' ||
    filters.value.mediaType !== undefined ||
    filters.value.status !== undefined,
);
const clearFilters = () => {
  search.value = '';
  change({ search: '', mediaType: undefined, status: undefined });
};

const views = ['grid', 'list'] as const;
const view = useLocalStorage<(typeof views)[number]>('library-view', 'grid');

const typeLabels: Record<LibraryMediaType, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
};
const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';

const items = computed(() => store.data?.items ?? []);
const total = computed(() => store.data?.total ?? 0);
const countLabel = computed(
  () => `${String(total.value)} ${total.value === 1 ? 'title' : 'titles'}`,
);
</script>

<template>
  <ScreenPage title="Library">
    <template #actions>
      <Button as-child>
        <RouterLink to="/library/add">
          <PlusIcon data-icon="inline-start" />
          Add title
        </RouterLink>
      </Button>
    </template>

    <RemovedNotice />

    <div class="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:gap-x-4">
      <div class="relative md:w-72">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          v-model="search"
          type="search"
          aria-label="Search the library"
          placeholder="Search the library"
          class="h-11 pl-9 md:h-9"
        />
      </div>

      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ToggleGroup
          type="single"
          variant="outline"
          :spacing="2"
          aria-label="Media type"
          :model-value="filters.mediaType"
          @update:model-value="change({ mediaType: oneOf(libraryMediaTypes, $event) })"
        >
          <ToggleGroupItem
            v-for="type in libraryMediaTypes"
            :key="type"
            :value="type"
            :class="chipClass"
          >
            {{ typeLabels[type] }}
          </ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          type="single"
          variant="outline"
          :spacing="2"
          aria-label="Status"
          :model-value="filters.status"
          @update:model-value="change({ status: oneOf<TitleStatus>(titleStatuses, $event) })"
        >
          <ToggleGroupItem
            v-for="status in titleStatuses"
            :key="status"
            :value="status"
            :class="chipClass"
            :title="statusDetails[status].description"
          >
            {{ statusDetails[status].label }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div class="flex items-center justify-between gap-2 md:w-full">
        <p class="text-sm text-muted-foreground" aria-live="polite">
          <template v-if="store.data">{{ countLabel }}</template>
        </p>
        <div class="flex items-center gap-2">
          <NativeSelect
            :model-value="filters.sort"
            aria-label="Sort by"
            class="[&_select]:h-11 md:[&_select]:h-9"
            @update:model-value="change({ sort: $event as LibrarySort })"
          >
            <NativeSelectOption v-for="sort in librarySorts" :key="sort.value" :value="sort.value">
              {{ sort.label }}
            </NativeSelectOption>
          </NativeSelect>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="View"
            :model-value="view"
            @update:model-value="view = oneOf(views, $event) ?? view"
          >
            <ToggleGroupItem value="grid" aria-label="Posters" title="Posters">
              <LayoutGridIcon />
            </ToggleGroupItem>
            <ToggleGroupItem value="list" aria-label="List" title="List">
              <ListIcon />
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>
    </div>

    <Alert v-if="store.error !== undefined && store.data" variant="destructive">
      <AlertTitle>Couldn't refresh the library</AlertTitle>
      <AlertDescription>What you see may be out of date.</AlertDescription>
    </Alert>

    <div
      v-if="store.state === 'loading'"
      class="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] md:gap-x-4"
      aria-busy="true"
      aria-label="Loading the library"
    >
      <Skeleton v-for="index in 12" :key="index" class="aspect-2/3 w-full rounded-md" />
    </div>

    <Empty v-else-if="store.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><LibraryIcon /></EmptyMedia>
        <EmptyTitle>The library didn't load</EmptyTitle>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="store.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="store.state === 'empty' && filtered">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <EmptyTitle>Nothing matches</EmptyTitle>
        <EmptyDescription>No title in the library fits these filters.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="clearFilters">
          <XIcon data-icon="inline-start" />
          Clear filters
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="store.state === 'empty'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><LibraryIcon /></EmptyMedia>
        <EmptyTitle>Your library is empty</EmptyTitle>
        <EmptyDescription>Add a film, series or anime to start.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button as-child>
          <RouterLink to="/library/add">
            <PlusIcon data-icon="inline-start" />
            Add title
          </RouterLink>
        </Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <ul
        v-if="view === 'grid'"
        class="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] md:gap-x-4"
        aria-label="Titles"
      >
        <li v-for="(title, index) in items" :key="title.id" class="min-w-0">
          <TitleCard :title :eager="index < 12" />
        </li>
      </ul>
      <ul v-else class="-mx-2 flex flex-col" aria-label="Titles">
        <li v-for="title in items" :key="title.id">
          <TitleRow :title />
        </li>
      </ul>
      <div v-if="items.length < total" class="flex justify-center">
        <Button variant="outline" :disabled="store.loading" @click="store.showMore()">
          Show more
        </Button>
      </div>
    </template>
  </ScreenPage>
</template>
