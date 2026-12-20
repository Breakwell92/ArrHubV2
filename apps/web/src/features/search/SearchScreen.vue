<script setup lang="ts">
import type { SearchTarget } from '@arrhub/contracts';
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/api';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { useResource } from '@/stores/_base/resource';
import SearchResults from './SearchResults.vue';
import TitleHeader from './TitleHeader.vue';
import TitlePicker from './TitlePicker.vue';

/**
 * Every release for a title, and why it was ranked or rejected. Opened from the library as
 * `/search?titleId=…`, with `seasonId` or `episodeId` for one season or episode.
 */
const route = useRoute();

const single = (value: unknown): string | undefined => {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first !== '' ? first : undefined;
};

const target = computed(() => {
  const titleId = single(route.query['titleId']);
  if (titleId === undefined) return undefined;
  const seasonId = single(route.query['seasonId']);
  const episodeId = single(route.query['episodeId']);
  // The server checks the ids, and answers 404 for one it doesn't know.
  return {
    titleId,
    ...(seasonId !== undefined && { seasonId }),
    ...(episodeId !== undefined && { episodeId }),
  } as SearchTarget;
});
const targetKey = computed(() => JSON.stringify(target.value ?? {}));

const title = useResource((signal) => {
  const titleId = target.value?.titleId;
  return titleId === undefined
    ? Promise.resolve(undefined)
    : api.library.get({ params: { titleId }, signal });
});
title.keepFresh();
watch(
  () => target.value?.titleId,
  () => void title.refresh(),
);
</script>

<template>
  <ScreenPage title="Search">
    <template v-if="target">
      <TitleHeader
        :key="`title-${target.titleId}`"
        :title-id="target.titleId"
        :title="title.data.value?.id === target.titleId ? title.data.value : undefined"
        :season-id="target.seasonId"
        :episode-id="target.episodeId"
      />
      <SearchResults :key="targetKey" :target />
    </template>
    <TitlePicker v-else />
  </ScreenPage>
</template>
