<script setup lang="ts">
import type { TitleId } from '@arrhub/contracts';
import CopyMagnetButton from './CopyMagnetButton.vue';
import { useTitleMagnets } from './magnets';

/** A magnet link for each torrent, for albums and games: one torrent there is often many files. */
const props = defineProps<{ titleId: TitleId }>();
const { magnets } = useTitleMagnets(() => props.titleId);
</script>

<template>
  <ul v-if="magnets.length > 0" class="flex flex-col gap-3" aria-label="Magnet links">
    <li v-for="magnet in magnets" :key="magnet.magnetUri" class="flex flex-col gap-1">
      <span v-if="magnets.length > 1" class="text-xs break-all text-muted-foreground">
        {{ magnet.releaseName }}
      </span>
      <CopyMagnetButton
        class="self-start"
        :release-name="magnet.releaseName"
        :link="magnet.magnetUri"
      />
    </li>
  </ul>
</template>
