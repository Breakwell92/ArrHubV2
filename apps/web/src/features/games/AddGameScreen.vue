<script setup lang="ts">
import type { LibraryTitleDetail, MetadataResult } from '@arrhub/contracts';
import { ChevronLeftIcon, CircleCheckIcon, PlusIcon, SearchIcon, SearchXIcon } from '@lucide/vue';
import { useDebounceFn, useMediaQuery } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router';
import { api } from '@/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import PosterImage from '@/features/library/PosterImage.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { useResource } from '@/stores/_base/resource';
import AddGameForm from './AddGameForm.vue';
import { useGamesStore } from './games-store';

/** Looks up a game at IGDB and adds it, on the platforms chosen. What is typed is in the address. */
const route = useRoute();
const router = useRouter();
const ownRoute = route.name;

const first = (value: LocationQuery[string] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? undefined;
const query = computed(() => (route.name === ownRoute ? (first(route.query['q']) ?? '') : ''));

const typed = shallowRef(query.value);
const searchSoon = useDebounceFn((value: string) => {
  const q = value.trim();
  void router.replace({ query: q ? { q } : {} });
}, 300);
watch(typed, (value) => void searchSoon(value));

const results = useResource(
  async (signal) => {
    if (!query.value) return [];
    const { results: found } = await api.metadata.search({
      query: { query: query.value, mediaType: 'game' },
      signal,
    });
    return found.filter(({ mediaType }) => mediaType === 'game');
  },
  { isEmpty: (found) => found.length === 0, answersQuery: true },
);
results.keepFresh();
watch(query, () => void results.refresh());

const keyOf = ({ externalIds }: MetadataResult) =>
  Object.entries(externalIds)
    .map(([source, value]) => `${source}=${value}`)
    .join(',');

const chosen = shallowRef<MetadataResult>();
const sheetOpen = computed({
  get: () => chosen.value !== undefined,
  set: (open) => {
    if (!open) chosen.value = undefined;
  },
});
const wide = useMediaQuery('(min-width: 768px)');

const games = useGamesStore();
const onAdded = (title: LibraryTitleDetail) => {
  chosen.value = undefined;
  games.stale();
  void router.push(`/games/${title.id}`);
};
</script>

<template>
  <ScreenPage title="Add a game">
    <template #actions>
      <Button variant="ghost" as-child class="text-muted-foreground">
        <RouterLink to="/games">
          <ChevronLeftIcon data-icon="inline-start" />
          Games
        </RouterLink>
      </Button>
    </template>

    <div class="flex w-full max-w-3xl flex-col gap-4 md:gap-5">
      <div class="relative">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          v-model="typed"
          type="search"
          autofocus
          aria-label="Game title"
          placeholder="Game title"
          class="h-11 pl-9 md:h-9"
        />
      </div>

      <Empty v-if="!query">
        <EmptyHeader>
          <EmptyMedia variant="icon"><SearchIcon /></EmptyMedia>
          <EmptyTitle>Look a game up</EmptyTitle>
          <EmptyDescription>
            Type its name to find it at IGDB. You choose its platforms next.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>

      <div
        v-else-if="results.state.value === 'loading'"
        class="flex flex-col gap-3"
        aria-busy="true"
      >
        <div v-for="index in 4" :key="index" class="flex gap-3">
          <Skeleton class="aspect-2/3 w-14 shrink-0 rounded-md" />
          <div class="flex flex-1 flex-col gap-2 py-1">
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-3 w-1/4" />
          </div>
        </div>
      </div>

      <Alert v-else-if="results.state.value === 'error'" variant="destructive">
        <AlertTitle>The search didn't work</AlertTitle>
        <AlertDescription>IGDB may be unreachable. Try again in a moment.</AlertDescription>
      </Alert>

      <Empty v-else-if="results.state.value === 'empty'">
        <EmptyHeader>
          <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
          <EmptyTitle>Nothing found</EmptyTitle>
          <EmptyDescription>Check the spelling, or try fewer words.</EmptyDescription>
        </EmptyHeader>
      </Empty>

      <ul v-else class="-mx-2 flex flex-col" aria-label="Games found">
        <li
          v-for="result in results.data.value"
          :key="keyOf(result)"
          class="flex items-start gap-3 rounded-md px-2 py-2.5"
        >
          <PosterImage :src="result.posterUrl" class="w-14 shrink-0 md:w-16" />
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <span class="font-medium">{{ result.title }}</span>
            <span v-if="result.year" class="text-xs text-muted-foreground">{{ result.year }}</span>
            <p v-if="result.overview" class="line-clamp-2 text-xs text-muted-foreground md:text-sm">
              {{ result.overview }}
            </p>
          </div>
          <Button v-if="result.library" as-child variant="ghost" class="shrink-0 text-brand">
            <RouterLink :to="`/games/${result.library.titleId}`">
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
              <SheetDescription>{{ chosen.year ?? 'Game' }}</SheetDescription>
            </div>
          </SheetHeader>
          <div class="px-4">
            <AddGameForm :result="chosen" @added="onAdded" />
          </div>
        </template>
      </SheetContent>
    </Sheet>
  </ScreenPage>
</template>
