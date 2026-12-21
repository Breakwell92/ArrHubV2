<script setup lang="ts">
import type { Character } from '@arrhub/contracts';
import { RouterLink } from 'vue-router';
import PosterImage from '@/features/library/PosterImage.vue';
import { personPath } from './links';

/** An anime's character, with links to the people who voice them in Japanese and English. */
defineProps<{ character: Character }>();

const languages = { japanese: 'JP', english: 'EN' } as const;
</script>

<template>
  <li class="flex w-36 shrink-0 snap-start flex-col gap-1.5 md:w-40" data-character>
    <PosterImage :src="character.photoUrl" :alt="character.name" class="w-24 md:w-28" />
    <span class="flex flex-col px-0.5">
      <span class="truncate text-[13px] font-medium">{{ character.name }}</span>
      <span v-if="character.role" class="text-xs text-muted-foreground capitalize">
        {{ character.role }}
      </span>
    </span>
    <ul v-if="character.voiceActors.length > 0" class="flex flex-col" aria-label="Voiced by">
      <li v-for="voice in character.voiceActors" :key="voice.personId">
        <RouterLink
          :to="personPath('anilist', voice.personId)"
          class="flex min-h-9 items-center gap-1.5 rounded-sm px-0.5 text-xs text-brand underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span
            class="rounded-sm border px-1 text-[10px] font-medium text-muted-foreground"
            :title="voice.language === 'japanese' ? 'Japanese voice' : 'English voice'"
          >
            {{ languages[voice.language] }}
          </span>
          <span class="truncate">{{ voice.name }}</span>
        </RouterLink>
      </li>
    </ul>
  </li>
</template>
