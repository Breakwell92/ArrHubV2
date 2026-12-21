<script setup lang="ts">
import type { LibraryTitle } from '@arrhub/contracts';
import { ChevronRightIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { mediaTypeLabels } from './format';
import PosterImage from './PosterImage.vue';
import StateIcon from './StateIcon.vue';
import { titleStateOf, titleStates } from './title-state';

/** A row in the list view. */
defineProps<{ title: LibraryTitle }>();
</script>

<template>
  <RouterLink
    :to="`/library/${title.id}`"
    class="flex min-h-11 items-center gap-3 rounded-md px-2 py-2 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
  >
    <PosterImage :src="title.posterUrl" class="w-11 shrink-0 rounded-sm" />
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="truncate font-medium">{{ title.title }}</span>
      <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span>{{
          [title.year, mediaTypeLabels[title.mediaType]].filter(Boolean).join(' · ')
        }}</span>
        <span class="flex items-center gap-1">
          <StateIcon :title />
          {{ titleStates[titleStateOf(title)].label }}
        </span>
      </span>
    </span>
    <ChevronRightIcon class="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
  </RouterLink>
</template>
