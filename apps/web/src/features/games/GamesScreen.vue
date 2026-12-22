<script setup lang="ts">
import type { GamePlatform } from '@arrhub/contracts';
import {
  Gamepad2Icon,
  ListFilterIcon,
  PlusIcon,
  RotateCwIcon,
  SearchXIcon,
  XIcon,
} from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import FilterChoice from '@/components/FilterChoice.vue';
import type { FilterOption } from '@/components/filter-choice';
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
import RemovedNotice from '@/features/library/RemovedNotice.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import GameCard from './GameCard.vue';
import { useGamesStore } from './games-store';
import { allPlatforms, platformNames } from './platforms';
import { isAdmin } from '@/stores/session';

/** The games, as covers with their platforms. The platform chosen is in the address. */
const route = useRoute();
const router = useRouter();

const games = useGamesStore();
games.keepFresh();

const search = shallowRef('');
const platform = computed(() => allPlatforms.find((one) => one === route.query['platform']));
const choosePlatform = (value: GamePlatform | undefined) => {
  void router.replace({ query: value ? { platform: value } : {} });
};

// Only the platforms some game is wanted on, in the contract's order.
const platformOptions = computed<FilterOption<GamePlatform>[]>(() => {
  const present = new Set(
    (games.data ?? []).flatMap(({ platforms }) => platforms.map((one) => one.platform)),
  );
  return allPlatforms
    .filter((one) => present.has(one))
    .map((one) => ({ value: one, label: platformNames[one].name }));
});

const shown = computed(() => {
  const text = search.value.trim().toLowerCase();
  return (games.data ?? []).filter(
    (game) =>
      game.title.toLowerCase().includes(text) &&
      (platform.value === undefined ||
        game.platforms.some((one) => one.platform === platform.value)),
  );
});
const filtered = computed(() => search.value.trim() !== '' || platform.value !== undefined);
const placeholder = computed(() => {
  const count = games.data?.length;
  return count === undefined
    ? 'Filter games…'
    : `Filter ${String(count)} ${count === 1 ? 'game' : 'games'}…`;
});
const clearFilters = () => {
  search.value = '';
  choosePlatform(undefined);
};

const gridClass =
  'grid grid-cols-3 gap-x-2.5 gap-y-3 sm:grid-cols-4 md:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] md:gap-x-4 md:gap-y-4';
</script>

<template>
  <ScreenPage title="Games" class="max-md:pb-24">
    <template v-if="isAdmin" #actions>
      <Button variant="outline" as-child class="max-md:hidden">
        <RouterLink to="/settings/game-categories">Categories</RouterLink>
      </Button>
      <Button as-child class="max-md:hidden">
        <RouterLink to="/games/add">
          <PlusIcon data-icon="inline-start" />
          Add a game
        </RouterLink>
      </Button>
    </template>

    <RemovedNotice />

    <div class="flex flex-col gap-3 md:flex-row md:items-center">
      <div class="relative min-w-0 flex-1 md:max-w-sm">
        <ListFilterIcon
          class="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground md:left-3 md:size-4"
          aria-hidden="true"
        />
        <Input
          v-model="search"
          type="text"
          role="searchbox"
          autocomplete="off"
          aria-label="Filter games by name"
          :placeholder
          class="h-11 rounded-full pr-11 pl-12 md:h-9 md:pr-9 md:pl-9"
        />
        <button
          v-if="search !== ''"
          type="button"
          aria-label="Clear the text"
          class="absolute top-0 right-0 flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9"
          @click="search = ''"
        >
          <XIcon class="size-4" aria-hidden="true" />
        </button>
      </div>
      <FilterChoice
        v-if="platformOptions.length > 1"
        label="Platform"
        all-label="All platforms"
        :options="platformOptions"
        :model-value="platform"
        @update:model-value="choosePlatform"
      />
    </div>

    <div
      v-if="games.state === 'loading'"
      :class="gridClass"
      aria-busy="true"
      aria-label="Loading the games"
    >
      <Skeleton v-for="index in 9" :key="index" class="aspect-2/3 w-full rounded-md" />
    </div>

    <Empty v-else-if="games.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Gamepad2Icon /></EmptyMedia>
        <EmptyTitle>The games didn't load</EmptyTitle>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="games.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="games.state === 'empty'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Gamepad2Icon /></EmptyMedia>
        <EmptyTitle>No games yet</EmptyTitle>
        <EmptyDescription v-if="isAdmin"
          >Add a game from IGDB, and choose the platforms you want it on.</EmptyDescription
        >
      </EmptyHeader>
      <EmptyContent v-if="isAdmin">
        <Button as-child>
          <RouterLink to="/games/add"><PlusIcon data-icon="inline-start" />Add a game</RouterLink>
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="shown.length === 0 && filtered">
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <EmptyTitle>Nothing matches</EmptyTitle>
        <EmptyDescription>No games match the filter.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="clearFilters">
          <XIcon data-icon="inline-start" />
          Clear filters
        </Button>
      </EmptyContent>
    </Empty>

    <ul v-else :class="gridClass" aria-label="Games">
      <li v-for="(game, index) in shown" :key="game.id" class="min-w-0">
        <GameCard :game :eager="index < 12" />
      </li>
    </ul>

    <RouterLink
      v-if="isAdmin"
      to="/games/add"
      aria-label="Add a game"
      class="fixed right-[calc(env(safe-area-inset-right)+1rem)] bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+1rem)] z-30 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:hidden"
    >
      <PlusIcon class="size-6" aria-hidden="true" />
    </RouterLink>
  </ScreenPage>
</template>
