<script setup lang="ts">
import type { Episode, MediaFile } from '@arrhub/contracts';
import { DownloadIcon, FileVideoIcon, PlayIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Badge } from '@/components/ui/badge';
import { episodeCode, fileName, formatBytes, formatDate } from './format';
import { screenLinks } from './links';
import ScreenLinkButton from './ScreenLinkButton.vue';

/** The files of a title, newest first, each with play and download. */
const props = defineProps<{ files: MediaFile[]; episodes: Episode[] }>();

const byId = computed(() => new Map(props.episodes.map((episode) => [episode.id, episode])));
const sorted = computed(() => [...props.files].sort((a, b) => b.addedAt.localeCompare(a.addedAt)));

const covers = (file: MediaFile) =>
  file.episodeIds
    .map((id) => byId.value.get(id))
    .filter((episode) => episode !== undefined)
    .map(episodeCode)
    .join(', ');
</script>

<template>
  <ul class="flex flex-col divide-y">
    <li
      v-for="file in sorted"
      :key="file.id"
      class="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
    >
      <div class="flex min-w-0 flex-1 items-start gap-3">
        <FileVideoIcon class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="flex min-w-0 flex-col gap-1">
          <span class="font-medium break-all">{{ fileName(file.path) }}</span>
          <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Badge v-if="file.quality" variant="secondary">{{ file.quality }}</Badge>
            <span>{{ formatBytes(file.sizeBytes) }}</span>
            <span v-if="file.releaseGroup">{{ file.releaseGroup }}</span>
            <span v-if="covers(file)">{{ covers(file) }}</span>
            <span>Added {{ formatDate(file.addedAt) }}</span>
          </span>
        </div>
      </div>
      <div class="flex shrink-0 gap-2 pl-7 sm:pl-0">
        <ScreenLinkButton
          :to="screenLinks.play(file.id)"
          label="Play"
          :icon="PlayIcon"
          variant="secondary"
          size="sm"
        />
        <ScreenLinkButton
          :to="screenLinks.download(file.id)"
          label="Download"
          :icon="DownloadIcon"
          variant="outline"
          size="sm"
        />
      </div>
    </li>
  </ul>
</template>
