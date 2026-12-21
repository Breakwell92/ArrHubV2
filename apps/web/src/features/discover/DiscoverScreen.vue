<script setup lang="ts">
import type { DiscoverSection, LibraryTitleDetail, MetadataResult } from '@arrhub/contracts';
import { CompassIcon, RotateCwIcon, SearchIcon } from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, shallowRef } from 'vue';
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import AddTitleForm from '@/features/library/AddTitleForm.vue';
import {
  type LibraryMediaType,
  libraryMediaTypes,
  mediaTypeLabels,
} from '@/features/library/format';
import { useLibraryOptionsStore } from '@/features/library/options-store';
import PosterImage from '@/features/library/PosterImage.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import DiscoverRow from './DiscoverRow.vue';
import { useDiscoverStore } from './discover-store';

const route = useRoute();
const router = useRouter();
const store = useDiscoverStore();
store.keepFresh();
// The defaults for adding in one tap, ready before the first tap.
useLibraryOptionsStore().keepFresh();

const first = (value: LocationQuery[string] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? undefined;

// In the address, so coming back from a title keeps the choice.
const mediaType = computed(() =>
  libraryMediaTypes.find((type) => type === first(route.query['type'])),
);
const choose = (value: unknown) => {
  const type = libraryMediaTypes.find((option) => option === value);
  void router.replace({ query: type ? { type } : {} });
};

const typeLabels: Record<LibraryMediaType, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
};
const chipClass =
  'h-9 rounded-full px-3.5 text-muted-foreground data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';

const headings: Record<Exclude<DiscoverSection['kind'], 'because_you_have'>, string> = {
  trending: 'Trending',
  popular: 'Popular',
  upcoming: 'Coming soon',
};

/** The rows with something left after the media type, music and games taken out. */
const rows = computed(() =>
  (store.data ?? [])
    .map((row) => ({
      row,
      key: row.kind === 'because_you_have' ? `${row.kind}:${row.titleId}` : row.kind,
      heading:
        row.kind === 'because_you_have' ? `Because you have ${row.titleName}` : headings[row.kind],
      items: row.items.filter((item) =>
        mediaType.value
          ? item.mediaType === mediaType.value
          : libraryMediaTypes.some((type) => type === item.mediaType),
      ),
    }))
    .filter(({ items }) => items.length > 0),
);

const chosen = shallowRef<MetadataResult>();
const sheetOpen = computed({
  get: () => chosen.value !== undefined,
  set: (open) => {
    if (!open) chosen.value = undefined;
  },
});
const wide = useMediaQuery('(min-width: 768px)');

const onAdded = (result: MetadataResult, title: LibraryTitleDetail) => {
  store.markAdded(result, title);
  chosen.value = undefined;
};
</script>

<template>
  <ScreenPage title="Discover">
    <template #actions>
      <Button variant="ghost" as-child class="text-muted-foreground">
        <RouterLink to="/library/add">
          <SearchIcon data-icon="inline-start" />
          Find a title
        </RouterLink>
      </Button>
    </template>

    <ToggleGroup
      type="single"
      variant="outline"
      :spacing="2"
      aria-label="Media type"
      :model-value="mediaType"
      @update:model-value="choose"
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

    <div v-if="store.state === 'loading'" class="flex flex-col gap-6" aria-busy="true">
      <div v-for="row in 3" :key="row" class="flex flex-col gap-2.5 overflow-hidden">
        <Skeleton class="h-5 w-32" />
        <div class="flex gap-3 md:gap-4">
          <div v-for="card in 8" :key="card" class="flex w-30 shrink-0 flex-col gap-1.5 md:w-36">
            <Skeleton class="aspect-2/3 w-full" />
            <div class="h-10" />
          </div>
        </div>
      </div>
    </div>

    <Alert v-else-if="store.state === 'error'" variant="destructive">
      <AlertTitle>Discover didn't load</AlertTitle>
      <AlertDescription class="flex flex-col items-start gap-3">
        The metadata provider may be unreachable. Try again in a moment.
        <Button variant="outline" @click="store.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </AlertDescription>
    </Alert>

    <Empty v-else-if="rows.length === 0">
      <EmptyHeader>
        <EmptyMedia variant="icon"><CompassIcon /></EmptyMedia>
        <EmptyTitle>Nothing to suggest</EmptyTitle>
        <EmptyDescription>
          {{
            mediaType
              ? `There are no ${typeLabels[mediaType].toLowerCase()} to suggest right now.`
              : 'The metadata providers have nothing to suggest right now.'
          }}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent v-if="mediaType">
        <Button variant="outline" @click="choose(undefined)">Show everything</Button>
      </EmptyContent>
    </Empty>

    <div v-else class="flex flex-col gap-5 md:gap-6">
      <DiscoverRow
        v-for="{ row, key, heading, items } in rows"
        :key
        :heading
        :items
        @open="chosen = $event"
      >
        <template v-if="row.kind === 'because_you_have'" #heading>
          Because you have
          <RouterLink
            :to="`/library/${row.titleId}`"
            class="text-brand underline-offset-4 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          >
            {{ row.titleName }}
          </RouterLink>
        </template>
      </DiscoverRow>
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
          <div class="flex flex-col gap-4 px-4">
            <p v-if="chosen.overview" class="text-sm text-muted-foreground">
              {{ chosen.overview }}
            </p>
            <AddTitleForm :result="chosen" @added="onAdded(chosen, $event)" />
          </div>
        </template>
      </SheetContent>
    </Sheet>
  </ScreenPage>
</template>
