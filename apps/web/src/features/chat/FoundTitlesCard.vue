<script setup lang="ts">
import { computed } from 'vue';
import CandidateChip from './CandidateChip.vue';
import type { AnimeRef, CandidateRef } from './tool-cards';

/**
 * What find_title found: anime with their AniList names, and films and series as handles, whose
 * names are looked up for the screen only. Its notes are guidance for the model, so they stay out.
 */
const props = defineProps<{ anime: AnimeRef[]; candidates: CandidateRef[] }>();

const stateLabels: Record<string, string> = {
  owned: 'In your library',
  wanted: 'Wanted',
  new: 'Not in your library',
};
const animeRows = computed(() =>
  props.anime.map((one) => ({
    ...one,
    details: [
      'Anime',
      one.year === undefined ? undefined : String(one.year),
      one.format?.toUpperCase(),
      stateLabels[one.state ?? ''],
    ]
      .filter((detail) => detail !== undefined)
      .join(' · '),
  })),
);
</script>

<template>
  <div class="flex flex-col" data-testid="found-card">
    <p v-if="anime.length === 0 && candidates.length === 0" class="text-muted-foreground">
      Nothing found.
    </p>
    <ul v-else class="flex flex-col divide-y divide-border">
      <li
        v-for="one in animeRows"
        :key="one.anilistId"
        class="flex flex-col py-1.5 first:pt-0 last:pb-0"
        data-testid="found-anime"
      >
        <span class="font-medium">{{ one.name }}</span>
        <span class="text-xs text-muted-foreground">{{ one.details }}</span>
      </li>
      <li
        v-for="candidate in candidates"
        :key="candidate.handle"
        class="py-1.5 first:pt-0 last:pb-0"
      >
        <CandidateChip :candidate />
      </li>
    </ul>
  </div>
</template>
