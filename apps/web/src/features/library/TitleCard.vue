<script setup lang="ts">
import type { LibraryTitle } from '@arrhub/contracts';
import { RouterLink } from 'vue-router';
import { mediaTypeLabels, statusDetails } from './format';
import PosterImage from './PosterImage.vue';

/** A poster in the grid. */
defineProps<{ title: LibraryTitle; eager?: boolean }>();

const dots = {
  downloaded: 'bg-primary',
  wanted: 'bg-warning',
  missing: 'bg-faint-foreground',
};
</script>

<template>
  <RouterLink
    :to="`/library/${title.id}`"
    class="group flex min-w-0 flex-col gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
  >
    <PosterImage
      :src="title.posterUrl"
      :eager
      class="transition-colors group-hover:border-brand/50"
    >
      <span
        class="absolute top-1.5 right-1.5 flex items-center gap-1 rounded-full bg-background/85 px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-sm"
      >
        <span class="size-1.5 rounded-full" :class="dots[title.status]" aria-hidden="true" />
        {{ statusDetails[title.status].label }}
      </span>
    </PosterImage>
    <span class="flex flex-col px-0.5">
      <span class="truncate text-[13px] font-medium">{{ title.title }}</span>
      <span class="truncate text-xs text-muted-foreground">
        {{ [title.year, mediaTypeLabels[title.mediaType]].filter(Boolean).join(' · ') }}
      </span>
    </span>
  </RouterLink>
</template>
