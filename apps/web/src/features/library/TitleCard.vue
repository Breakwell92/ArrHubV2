<script setup lang="ts">
import type { LibraryTitle } from '@arrhub/contracts';
import { RouterLink } from 'vue-router';
import PosterImage from './PosterImage.vue';
import StateIcon from './StateIcon.vue';
import { titleStateOf, titleStates } from './title-state';

/** A poster in the grid, with its state and name beneath, as in v1. */
defineProps<{ title: LibraryTitle; eager?: boolean }>();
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
    />
    <!-- Always two lines high, so the posters line up whether a name wraps or not. -->
    <span class="flex h-8 gap-1 text-xs leading-4 md:h-10 md:text-[13px] md:leading-5">
      <StateIcon :title class="md:mt-0.5" />
      <span class="line-clamp-2 min-w-0 wrap-break-word">{{ title.title }}</span>
      <span class="sr-only">, {{ titleStates[titleStateOf(title)].label }}</span>
    </span>
  </RouterLink>
</template>
