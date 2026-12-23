<script setup lang="ts">
import type { LibrarySection, LibraryTitleDetail, MetadataResult } from '@arrhub/contracts';
import { librarySectionOf } from '@arrhub/contracts';
import { ChevronLeftIcon, CircleCheckIcon, PlusIcon, SearchIcon, SearchXIcon } from '@lucide/vue';
import { useDebounceFn, useMediaQuery } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router';
import { api } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { useResource } from '@/stores/_base/resource';
import AddTitleForm from './AddTitleForm.vue';
import { type LibraryMediaType, libraryMediaTypes, mediaTypeLabels } from './format';
import PosterImage from './PosterImage.vue';
import { sectionById } from './sections';

/** Adds to one section, or anything when there is none, as from Discover. */
const props = defineProps<{ section?: LibrarySection }>();
const section = props.section && sectionById(props.section);
const types = section?.mediaTypes ?? libraryMediaTypes;
const hint = section?.addHint ?? 'Film, series or anime';
const back = section ?? { label: 'Discover', path: '/discover' };

const route = useRoute();
const router = useRouter();
const ownRoute = route.name;

const first = (value: LocationQuery[string] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? undefined;

// The search is in the address, so going back from the new title shows the same results.
const query = computed(() => (route.name === ownRoute ? (first(route.query['q']) ?? '') : ''));
const mediaType = computed(() => types.find((type) => type === first(route.query['type'])));

const change = (next: { q?: string; type?: LibraryMediaType | undefined }) => {
  const q = next.q ?? query.value;
  const type = 'type' in next ? next.type : mediaType.value;
  void router.replace({ query: { ...(q && { q }), ...(type && { type }) } });
};

const typed = shallowRef(query.value);
const searchSoon = useDebounceFn((value: string) => {
  change({ q: value.trim() });
}, 300);
watch(typed, (value) => void searchSoon(value));

const results = useResource(
  async (signal) => {
    if (!query.value) return [];
    const { results: found } = await api.metadata.search({
      query: { query: query.value, ...(mediaType.value && { mediaType: mediaType.value }) },
      signal,
    });
    // Music and games have their own screens.
    return found.filter(
      (result) =>
        types.some((type) => type === result.mediaType) &&
        (!section || librarySectionOf(result) === section.id),
    );
  },
  { isEmpty: (found) => found.length === 0, answersQuery: true },
);
results.keepFresh();
watch([query, mediaType], () => void results.refresh());

const typeLabels: Record<LibraryMediaType, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
};
const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';

const keyOf = ({ mediaType: type, externalIds }: MetadataResult) =>
  `${type}:${Object.entries(externalIds)
    .map(([source, value]) => `${source}=${value}`)
    .join(',')}`;

const chosen = shallowRef<MetadataResult>();
const sheetOpen = computed({
  get: () => chosen.value !== undefined,
  set: (open) => {
    if (!open) chosen.value = undefined;
  },
});
const wide = useMediaQuery('(min-width: 768px)');

const onAdded = (title: LibraryTitleDetail) => {
  chosen.value = undefined;
  void router.push(`/library/${title.id}`);
};
</script>

<template>
  <ScreenPage :title="section?.addLabel ?? 'Add a title'">
    <template #actions>
      <Button variant="ghost" as-child class="text-muted-foreground">
        <RouterLink :to="back.path">
          <ChevronLeftIcon data-icon="inline-start" />
          {{ back.label }}
        </RouterLink>
      </Button>
    </template>

    <div class="flex w-full max-w-3xl flex-col gap-4 md:gap-5">
      <div class="flex flex-col gap-3">
        <div class="relative">
          <SearchIcon
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            v-model="typed"
            type="search"
            autofocus
            :aria-label="hint"
            :placeholder="hint"
            class="h-11 pl-9 md:h-9"
          />
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          :spacing="2"
          aria-label="Media type"
          :model-value="mediaType"
          @update:model-value="change({ type: types.find((type) => type === $event) })"
        >
          <ToggleGroupItem v-for="type in types" :key="type" :value="type" :class="chipClass">
            {{ typeLabels[type] }}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <Empty v-if="!query">
        <EmptyHeader>
          <EmptyMedia variant="icon"><SearchIcon /></EmptyMedia>
          <EmptyTitle>Look something up</EmptyTitle>
          <EmptyDescription>Type a name to find it in the metadata providers.</EmptyDescription>
        </EmptyHeader>
      </Empty>

      <div
        v-else-if="results.state.value === 'loading'"
        class="flex flex-col gap-3"
        aria-busy="true"
      >
        <div v-for="index in 4" :key="index" class="flex gap-3">
          <Skeleton class="aspect-2/3 w-16 shrink-0 rounded-md" />
          <div class="flex flex-1 flex-col gap-2 py-1">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-3 w-1/4" />
            <Skeleton class="h-8 w-full" />
          </div>
        </div>
      </div>

      <Alert v-else-if="results.state.value === 'error'" variant="destructive">
        <AlertTitle>The search didn't work</AlertTitle>
        <AlertDescription>
          The metadata provider may be unreachable. Try again in a moment.
        </AlertDescription>
      </Alert>

      <Empty v-else-if="results.state.value === 'empty'">
        <EmptyHeader>
          <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
          <EmptyTitle>Nothing found</EmptyTitle>
          <EmptyDescription>Check the spelling, or try the original title.</EmptyDescription>
        </EmptyHeader>
      </Empty>

      <ul v-else class="-mx-2 flex flex-col" aria-label="Results">
        <li
          v-for="result in results.data.value"
          :key="keyOf(result)"
          class="flex items-start gap-3 rounded-md px-2 py-2.5"
        >
          <PosterImage :src="result.posterUrl" class="w-16 shrink-0 md:w-20" />
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <span class="font-medium">{{ result.title }}</span>
            <span class="text-xs text-muted-foreground">
              {{ [result.year, mediaTypeLabels[result.mediaType]].filter(Boolean).join(' · ') }}
            </span>
            <p v-if="result.overview" class="line-clamp-2 text-xs text-muted-foreground md:text-sm">
              {{ result.overview }}
            </p>
          </div>
          <Button v-if="result.library" as-child variant="ghost" class="shrink-0 text-brand">
            <RouterLink :to="`/library/${result.library.titleId}`">
              <CircleCheckIcon data-icon="inline-start" />
              In library
            </RouterLink>
          </Button>
          <Button
            v-else
            class="shrink-0"
            :aria-label="`Add ${result.title}`"
            @click="chosen = result"
          >
            <PlusIcon data-icon="inline-start" />
            Add
          </Button>
        </li>
      </ul>
    </div>

    <Sheet v-model:open="sheetOpen">
      <SheetContent
        :side="wide ? 'right' : 'bottom'"
        class="max-h-[92dvh] overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+1rem)] data-[side=bottom]:rounded-t-xl data-[side=right]:sm:max-w-md"
      >
        <template v-if="chosen">
          <SheetHeader class="flex-row items-center gap-3 pr-12">
            <PosterImage :src="chosen.posterUrl" class="w-12 shrink-0 rounded-sm" />
            <div class="flex min-w-0 flex-col gap-1">
              <SheetTitle class="truncate">Add {{ chosen.title }}</SheetTitle>
              <SheetDescription class="flex items-center gap-2">
                <Badge variant="secondary">{{ mediaTypeLabels[chosen.mediaType] }}</Badge>
                <span v-if="chosen.year">{{ chosen.year }}</span>
              </SheetDescription>
            </div>
          </SheetHeader>
          <div class="px-4">
            <AddTitleForm :result="chosen" @added="onAdded" />
          </div>
        </template>
      </SheetContent>
    </Sheet>
  </ScreenPage>
</template>
