<script setup lang="ts">
import type { LibraryTitleDetail } from '@arrhub/contracts';
import { ChevronLeftIcon, FilmIcon } from '@lucide/vue';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { api } from '@/api';
import { Skeleton } from '@/components/ui/skeleton';

/** The title being searched for, what part of it, and the way back to its page. */
const props = defineProps<{
  titleId: string;
  title: LibraryTitleDetail | undefined;
  seasonId?: string | undefined;
  episodeId?: string | undefined;
}>();

const pad = (value: number) => String(value).padStart(2, '0');

const scope = computed(() => {
  const { title, seasonId, episodeId } = props;
  if (!title) return undefined;
  if (episodeId !== undefined) {
    const episode = title.episodes.find(({ id }) => id === episodeId);
    if (!episode) return 'One episode';
    const code = `S${pad(episode.seasonNumber)}E${pad(episode.episodeNumber)}`;
    return episode.title ? `${code} · ${episode.title}` : code;
  }
  if (seasonId !== undefined) {
    const season = title.seasons.find(({ id }) => id === seasonId);
    if (!season) return 'One season';
    return season.name ?? `Season ${String(season.seasonNumber)}`;
  }
  if (title.mediaType === 'music') return 'Whole album';
  return title.mediaType === 'series' || title.mediaType === 'anime' ? 'Every season' : undefined;
});
</script>

<template>
  <div class="flex flex-col gap-3">
    <RouterLink
      :to="`/library/${titleId}`"
      class="-ml-2 inline-flex min-h-11 w-fit items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground md:min-h-8"
    >
      <ChevronLeftIcon class="size-4" aria-hidden="true" />
      {{ title ? `Back to ${title.title}` : 'Back to the title' }}
    </RouterLink>
    <div class="flex items-center gap-4">
      <div class="h-24 w-16 shrink-0 overflow-hidden rounded-lg bg-secondary md:h-30 md:w-20">
        <img
          v-if="title?.posterUrl"
          :src="api.url(title.posterUrl)"
          alt=""
          class="size-full object-cover"
        />
        <FilmIcon v-else class="m-auto mt-8 size-6 text-faint-foreground md:mt-11" />
      </div>
      <div v-if="title" class="flex min-w-0 flex-col gap-1">
        <h2 class="text-lg font-bold break-words md:text-xl">{{ title.title }}</h2>
        <p class="text-sm text-muted-foreground">
          <template v-if="title.year">{{ title.year }}</template>
          <template v-if="title.year && scope"> · </template>
          <template v-if="scope">{{ scope }}</template>
        </p>
      </div>
      <div v-else class="flex flex-1 flex-col gap-2">
        <Skeleton class="h-6 w-48" />
        <Skeleton class="h-4 w-24" />
      </div>
    </div>
  </div>
</template>
