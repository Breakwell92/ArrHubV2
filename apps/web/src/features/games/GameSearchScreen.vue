<script setup lang="ts">
import type { SearchTarget, TitleId } from '@arrhub/contracts';
import { ChevronLeftIcon, Gamepad2Icon } from '@lucide/vue';
import { computed, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { api } from '@/api';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import PosterImage from '@/features/library/PosterImage.vue';
import SearchResults from '@/features/search/SearchResults.vue';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { useResource } from '@/stores/_base/resource';
import AndroidWarning from './AndroidWarning.vue';
import { allPlatforms, platformName, platformStatusLabels, searchOrder } from './platforms';

/**
 * An interactive search for a game, which looks for one platform at a time: the platform is asked
 * for first, and kept in the address. Then it is the same search as any other title's.
 */
const props = defineProps<{ titleId: string }>();
const route = useRoute();
const router = useRouter();

const title = useResource((signal) =>
  api.library.get({ params: { titleId: props.titleId }, signal }),
);
title.keepFresh();
watch(
  () => props.titleId,
  () => void title.refresh(),
);

const detail = computed(() => title.data.value);
const choices = computed(() => searchOrder(detail.value?.platforms ?? []));
const platform = computed(() => allPlatforms.find((one) => one === route.query['platform']));
const choose = (value: unknown) => {
  const chosen = allPlatforms.find((one) => one === value);
  if (chosen) void router.replace({ query: { platform: chosen } });
};
const target = computed((): SearchTarget | undefined =>
  platform.value === undefined
    ? undefined
    : { titleId: props.titleId as TitleId, platform: platform.value },
);

const chipClass =
  'h-auto min-h-11 flex-col items-start gap-0 rounded-xl px-4 py-2 text-left data-[state=on]:border-brand/50 data-[state=on]:bg-primary/14 data-[state=on]:text-brand';
</script>

<template>
  <ScreenPage title="Search">
    <div class="flex flex-col gap-3">
      <RouterLink
        :to="`/games/${titleId}`"
        class="-ml-2 inline-flex min-h-11 w-fit items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground md:min-h-8"
      >
        <ChevronLeftIcon class="size-4" aria-hidden="true" />
        {{ detail ? `Back to ${detail.title}` : 'Back to the game' }}
      </RouterLink>
      <div class="flex items-center gap-4">
        <PosterImage :src="detail?.posterUrl" class="w-16 shrink-0 md:w-20" />
        <div v-if="detail" class="flex min-w-0 flex-col gap-1">
          <h2 class="text-lg font-bold break-words md:text-xl">{{ detail.title }}</h2>
          <p class="text-sm text-muted-foreground">
            {{ [detail.year, platform && platformName(platform)].filter(Boolean).join(' · ') }}
          </p>
        </div>
        <div v-else class="flex flex-1 flex-col gap-2">
          <Skeleton class="h-6 w-48" />
          <Skeleton class="h-4 w-24" />
        </div>
      </div>
    </div>

    <section class="flex flex-col gap-2" aria-labelledby="platform-heading">
      <h2 id="platform-heading" class="text-sm font-medium">
        {{ platform ? 'Platform' : 'Which platform should it look for?' }}
      </h2>
      <div v-if="!detail && title.state.value === 'loading'" class="flex gap-2">
        <Skeleton v-for="n in 2" :key="n" class="h-14 w-36 rounded-xl" />
      </div>
      <p v-else-if="title.state.value === 'error'" class="text-sm text-destructive" role="alert">
        The game didn't load. Is the server running?
      </p>
      <p v-else-if="choices.length === 0" class="text-sm text-muted-foreground">
        It isn't wanted on any platform yet.
        <RouterLink :to="`/games/${titleId}`" class="font-medium text-brand">Add one</RouterLink>
        first.
      </p>
      <ToggleGroup
        v-else
        type="single"
        variant="outline"
        :spacing="2"
        class="flex-wrap"
        aria-labelledby="platform-heading"
        :model-value="platform"
        @update:model-value="choose"
      >
        <ToggleGroupItem
          v-for="one in choices"
          :key="one.platform"
          :value="one.platform"
          :class="chipClass"
        >
          <span class="font-medium">{{ platformName(one.platform) }}</span>
          <span class="text-xs font-normal text-muted-foreground">
            {{ platformStatusLabels[one.status] }}
          </span>
        </ToggleGroupItem>
      </ToggleGroup>
    </section>

    <AndroidWarning v-if="platform === 'android'" />

    <SearchResults v-if="target" :key="target.platform" :target />
    <div
      v-else-if="choices.length > 0"
      class="flex flex-col items-center gap-2 rounded-xl bg-card px-4 py-10 text-center ring-1 ring-foreground/10"
    >
      <Gamepad2Icon class="size-6 text-faint-foreground" aria-hidden="true" />
      <p class="text-sm text-muted-foreground">
        Releases differ for each platform, so a search asks for one.
      </p>
    </div>
  </ScreenPage>
</template>
