<script setup lang="ts">
import type { DiscoverSection } from '@arrhub/contracts';
import { CompassIcon, RotateCwIcon, SearchIcon } from '@lucide/vue';
import { computed } from 'vue';
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router';
import FilterChoice from '@/components/FilterChoice.vue';
import type { FilterOption } from '@/components/filter-choice';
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
import { type LibraryMediaType, libraryMediaTypes } from '@/features/library/format';
import { useLibraryOptionsStore } from '@/features/library/options-store';
import ScreenPage from '@/layouts/ScreenPage.vue';
import DiscoverRow from './DiscoverRow.vue';
import { useDiscoverStore } from './discover-store';
import TmdbNotice from './TmdbNotice.vue';
import { isAdmin } from '@/stores/session';

const route = useRoute();
const router = useRouter();
const store = useDiscoverStore();
store.keepFresh();
// The defaults for adding in one tap, ready before the first tap.
if (isAdmin.value) useLibraryOptionsStore().keepFresh();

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
const typeOptions: FilterOption<LibraryMediaType>[] = libraryMediaTypes.map((type) => ({
  value: type,
  label: typeLabels[type],
}));

/** What tells a row from the others, and its heading. */
const labelOf = (row: DiscoverSection): { key: string; heading: string } => {
  switch (row.kind) {
    case 'trending':
      return { key: row.kind, heading: 'Trending' };
    case 'popular':
      return { key: row.kind, heading: 'Popular' };
    case 'upcoming':
      return { key: row.kind, heading: 'Coming soon' };
    case 'because_you_have':
      return { key: `${row.kind}:${row.titleId}`, heading: `Because you have ${row.titleName}` };
    case 'genre':
      return { key: `${row.kind}:${row.genre}`, heading: `Top in ${row.genre}` };
  }
};

/** The rows with something left after the media type, music and games taken out. */
const rows = computed(() =>
  (store.data ?? [])
    .map((row) => ({
      row,
      ...labelOf(row),
      items: row.items.filter((item) =>
        mediaType.value
          ? item.mediaType === mediaType.value
          : libraryMediaTypes.some((type) => type === item.mediaType),
      ),
    }))
    .filter(({ items }) => items.length > 0),
);

/** The media types shown that have nothing because a provider isn't set up, such as TMDB. */
const notice = computed(() =>
  store.unavailable.filter((entry) => !mediaType.value || entry.mediaType === mediaType.value),
);
/** The chosen type is one of those, so the notice says why it is empty. */
const explained = computed(() => mediaType.value !== undefined && notice.value.length > 0);
</script>

<template>
  <ScreenPage title="Discover">
    <template v-if="isAdmin" #actions>
      <Button variant="ghost" as-child class="text-muted-foreground">
        <RouterLink to="/library/add">
          <SearchIcon data-icon="inline-start" />
          Find a title
        </RouterLink>
      </Button>
    </template>

    <FilterChoice
      label="Media type"
      all-label="All types"
      :options="typeOptions"
      :model-value="mediaType"
      class="max-md:w-44"
      @update:model-value="choose"
    />

    <TmdbNotice v-if="notice.length > 0" :unavailable="notice" />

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

    <Empty v-else-if="rows.length === 0 && !explained">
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

    <div v-else-if="rows.length > 0" class="flex flex-col gap-5 md:gap-6">
      <DiscoverRow v-for="{ row, key, heading, items } in rows" :key :heading :items>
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
  </ScreenPage>
</template>
