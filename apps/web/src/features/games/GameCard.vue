<script setup lang="ts">
import { RouterLink } from 'vue-router';
import PosterImage from '@/features/library/PosterImage.vue';
import StateIcon from '@/features/library/StateIcon.vue';
import { titleStateOf, titleStates } from '@/features/library/title-state';
import type { GameEntry } from './games-store';
import PlatformBadge from './PlatformBadge.vue';

/** A game's cover with its platforms along the bottom, and its state and name beneath. */
defineProps<{ game: GameEntry; eager?: boolean }>();
</script>

<template>
  <RouterLink
    :to="`/games/${game.id}`"
    class="group flex min-w-0 flex-col gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
  >
    <PosterImage :src="game.posterUrl" :eager class="transition-colors group-hover:border-brand/50">
      <span
        v-if="game.platforms.length > 0"
        class="absolute inset-x-1 bottom-1 flex flex-wrap-reverse gap-0.5"
      >
        <PlatformBadge v-for="platform in game.platforms" :key="platform.platform" :platform />
      </span>
    </PosterImage>
    <span class="flex h-8 gap-1 text-xs leading-4 md:h-10 md:text-[13px] md:leading-5">
      <StateIcon :title="game" class="md:mt-0.5" />
      <span class="line-clamp-2 min-w-0 wrap-break-word">{{ game.title }}</span>
      <span class="sr-only">, {{ titleStates[titleStateOf(game)].label }}</span>
    </span>
  </RouterLink>
</template>
