<script setup lang="ts">
import type { LibrarySection } from '@arrhub/contracts';
import { ListFilterIcon, PlusIcon, RotateCwIcon, SearchXIcon, XIcon } from '@lucide/vue';
import { useDebounceFn, useLocalStorage } from '@vueuse/core';
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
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
import { Skeleton } from '@/components/ui/skeleton';
import ScreenPage from '@/layouts/ScreenPage.vue';
import LibraryMenus from './LibraryMenus.vue';
import { useSectionStore } from './library-store';
import RemovedNotice from './RemovedNotice.vue';
import { sectionById } from './sections';
import TitleCard from './TitleCard.vue';
import TitleRow from './TitleRow.vue';
import { usePosterSize } from './use-poster-size';

/** A section's titles, laid out as in v1: a filter box, a sort and a filter button, and posters. */
const props = defineProps<{ sectionId: LibrarySection }>();
const section = sectionById(props.sectionId);
const addPath = `${section.path}/add`;

const route = useRoute();
const router = useRouter();
const store = useSectionStore(section.id);

const textOf = ({ q }: LocationQuery) => (Array.isArray(q) ? q[0] : q) ?? '';

// The text is in the address, so going back from a title keeps it. The store remembers the sort and
// filter.
const search = shallowRef(textOf(route.query));
store.search = search.value;
store.keepFresh();

const here = () => route.path === section.path;
const setAddress = (text: string) => {
  // Typed just before leaving, which is no reason to change the next screen's address.
  if (here()) void router.replace({ query: text ? { q: text } : {} });
};
const searchSoon = useDebounceFn(setAddress, 250);
watch(search, (text) => void searchSoon(text));
watch(
  () => textOf(route.query),
  (text) => {
    // Leaving the screen empties the query too, which is no reason to load again.
    if (!here() || text === store.search) return;
    search.value = text;
    store.change({ search: text });
  },
);

const clearText = () => {
  search.value = '';
  setAddress('');
};
const clearFilters = () => {
  store.change({ filter: 'all' });
  clearText();
};

const view = useLocalStorage('library-view', 'grid');

const items = computed(() => store.data?.items ?? []);
const total = computed(() => store.data?.total ?? 0);
const filtered = computed(() => store.search !== '' || store.filter !== undefined);

const counted = (count: number) =>
  `${String(count)} ${count === 1 ? section.nouns.one : section.nouns.many}`;
const placeholder = computed(
  () => `Filter ${store.data ? counted(store.data.sectionTotal) : section.nouns.many}…`,
);
/** Read out after each change, as the box only counts the whole section. */
const count = computed(() => {
  if (!store.data) return '';
  return filtered.value
    ? `${String(total.value)} of ${counted(store.data.sectionTotal)}`
    : counted(total.value);
});
/** Such as: No films are wanted and match “dune”. */
const nothing = computed(() => {
  const reasons = [
    store.filter && `are ${store.filter.label.toLowerCase()}`,
    store.search && `match “${store.search}”`,
  ];
  return `No ${section.nouns.many} ${reasons.filter(Boolean).join(' and ')}.`;
});

const gridClass =
  'grid grid-cols-4 gap-x-2.5 gap-y-3 sm:grid-cols-5 md:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] md:gap-x-4 md:gap-y-4';
const { gridStyle, pinch } = usePosterSize(useTemplateRef('grid'));
</script>

<template>
  <!-- On a phone, room below the last row for the round button. -->
  <ScreenPage :title="section.label" class="max-md:pb-24">
    <template #actions>
      <Button as-child class="max-md:hidden">
        <RouterLink :to="addPath">
          <PlusIcon data-icon="inline-start" />
          {{ section.addLabel }}
        </RouterLink>
      </Button>
    </template>

    <RemovedNotice />

    <div class="flex items-center gap-1.5 md:gap-2">
      <div class="relative min-w-0 flex-1 md:max-w-sm">
        <ListFilterIcon
          class="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground md:left-3 md:size-4"
          aria-hidden="true"
        />
        <Input
          v-model="search"
          type="text"
          role="searchbox"
          enterkeyhint="search"
          autocomplete="off"
          :aria-label="`Filter ${section.nouns.many} by name`"
          :placeholder
          class="h-11 rounded-full pr-11 pl-12 md:h-9 md:pr-9 md:pl-9"
        />
        <button
          v-if="search !== ''"
          type="button"
          aria-label="Clear the text"
          class="absolute top-0 right-0 flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9"
          @click="clearText"
        >
          <XIcon class="size-4" aria-hidden="true" />
        </button>
      </div>
      <LibraryMenus v-model:view="view" :section="section.id" />
    </div>
    <p class="sr-only" aria-live="polite" data-testid="count">{{ count }}</p>

    <Alert v-if="store.error !== undefined && store.data" variant="destructive">
      <AlertTitle>Couldn't refresh the library</AlertTitle>
      <AlertDescription>What you see may be out of date.</AlertDescription>
    </Alert>

    <div
      v-if="store.state === 'loading'"
      :class="gridClass"
      :style="gridStyle"
      aria-busy="true"
      aria-label="Loading the library"
    >
      <Skeleton v-for="index in 16" :key="index" class="aspect-2/3 w-full rounded-md" />
    </div>

    <Empty v-else-if="store.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><component :is="section.icon" /></EmptyMedia>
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
        <EmptyDescription>{{ nothing }}</EmptyDescription>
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
        <EmptyMedia variant="icon"><component :is="section.icon" /></EmptyMedia>
        <EmptyTitle>No {{ section.nouns.many }} yet</EmptyTitle>
        <EmptyDescription>{{ section.emptyHint }}</EmptyDescription>
      </EmptyHeader>
    </Empty>

    <template v-else>
      <!-- Fills the screen, so a pinch below a short library counts too. -->
      <div v-if="view !== 'list'" class="flex-1 touch-pan-y" data-testid="posters" v-on="pinch">
        <ul
          ref="grid"
          :class="[gridClass, '[overflow-anchor:none]']"
          :style="gridStyle"
          aria-label="Titles"
        >
          <li v-for="(title, index) in items" :key="title.id" class="min-w-0">
            <TitleCard :title :eager="index < 16" />
          </li>
        </ul>
      </div>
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

    <RouterLink
      :to="addPath"
      :aria-label="section.addLabel"
      class="fixed right-[calc(env(safe-area-inset-right)+1rem)] bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+1rem)] z-30 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:hidden"
    >
      <PlusIcon class="size-6" aria-hidden="true" />
    </RouterLink>
  </ScreenPage>
</template>
