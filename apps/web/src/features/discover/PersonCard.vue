<script setup lang="ts">
import { RouterLink } from 'vue-router';
import PosterImage from '@/features/library/PosterImage.vue';

/** A person in a row: their photo, name and part, opening their page. */
defineProps<{ to: string; name: string; photoUrl?: string | undefined; detail?: string }>();
</script>

<template>
  <li class="w-24 shrink-0 snap-start md:w-28" data-person>
    <RouterLink
      :to
      class="group flex flex-col gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <PosterImage :src="photoUrl" class="transition-colors group-hover:border-brand/50" />
      <span class="flex min-h-10 flex-col px-0.5">
        <span class="line-clamp-2 text-[13px] leading-tight font-medium">{{ name }}</span>
        <span v-if="detail" class="truncate text-xs text-muted-foreground">{{ detail }}</span>
      </span>
    </RouterLink>
  </li>
</template>
