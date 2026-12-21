<script setup lang="ts">
import type { LibraryTitle } from '@arrhub/contracts';
import { RouterLink } from 'vue-router';
import PosterImage from '@/features/library/PosterImage.vue';
import StateIcon from '@/features/library/StateIcon.vue';
import { titleStateOf, titleStates } from '@/features/library/title-state';

/** An album's square cover, with its state, name and year beneath. */
defineProps<{ album: LibraryTitle; eager?: boolean }>();
</script>

<template>
  <RouterLink
    :to="`/music/albums/${album.id}`"
    class="group flex min-w-0 flex-col gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
  >
    <PosterImage
      :src="album.posterUrl"
      :eager
      class="aspect-square transition-colors group-hover:border-brand/50"
    />
    <span class="flex gap-1 text-xs leading-4 md:text-[13px] md:leading-5">
      <StateIcon :title="album" class="md:mt-0.5" />
      <span class="flex min-w-0 flex-col">
        <span class="truncate font-medium">{{ album.title }}</span>
        <span v-if="album.year" class="text-muted-foreground">{{ album.year }}</span>
      </span>
      <span class="sr-only">, {{ titleStates[titleStateOf(album)].label }}</span>
    </span>
  </RouterLink>
</template>
