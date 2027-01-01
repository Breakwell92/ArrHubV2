<script setup lang="ts">
import type { Episode, MediaFile, TitleId } from '@arrhub/contracts';
import { DownloadIcon, FileVideoIcon, PlayIcon } from '@lucide/vue';
import { computed, watch } from 'vue';
import { Badge } from '@/components/ui/badge';
import VerdictButton from '@/features/language-verdict/VerdictButton.vue';
import CopyMagnetButton from './CopyMagnetButton.vue';
import FindSubtitlesButton from './FindSubtitlesButton.vue';
import { episodeCode, fileName, formatBytes, formatDate } from './format';
import { screenLinks } from './links';
import { useTitleMagnets } from './magnets';
import ScreenLinkButton from './ScreenLinkButton.vue';
import { useTitleSubtitles } from './subtitles';
import { canDownload, isAdmin } from '@/stores/session';

/** The files of a title, newest first, each with play, download and a search for subtitles. */
const props = defineProps<{
  titleId: TitleId;
  files: MediaFile[];
  episodes: Episode[];
  /** Leaves out play and download, when the page already has them for its only file. */
  hideActions?: boolean;
}>();

const subtitles = useTitleSubtitles(() => props.titleId);
subtitles.keepFresh();
watch(
  () => props.titleId,
  () => void subtitles.refresh(),
);
const subtitlesById = computed(
  () => new Map(subtitles.data.value?.files.map((entry) => [entry.fileId, entry])),
);

const { magnetsOf } = useTitleMagnets(() => props.titleId);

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
  <p
    v-if="isAdmin && subtitles.data.value && !subtitles.data.value.enabled"
    class="mb-3 text-xs text-muted-foreground"
    data-testid="subtitles-off"
  >
    {{ subtitles.data.value.message ?? 'Subtitles are off' }}
  </p>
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
          <div v-if="file.verdict">
            <VerdictButton :verdict="file.verdict" :release-name="fileName(file.path)" />
          </div>
          <div class="mt-1 flex flex-wrap items-start gap-2 empty:hidden">
            <FindSubtitlesButton
              v-if="subtitles.data.value"
              :file-id="file.id"
              :subtitles="subtitlesById.get(file.id)"
              :enabled="subtitles.data.value.enabled"
              :disabled-reason="subtitles.data.value.message"
              @found="subtitles.replace"
            />
            <CopyMagnetButton
              v-for="magnet in magnetsOf(file.id)"
              :key="magnet.magnetUri"
              :release-name="magnet.releaseName"
              :link="magnet.magnetUri"
            />
          </div>
        </div>
      </div>
      <div v-if="!hideActions" class="flex shrink-0 gap-2 pl-7 sm:pl-0">
        <ScreenLinkButton
          :to="screenLinks.play(file.id)"
          label="Play"
          :icon="PlayIcon"
          variant="secondary"
          size="sm"
        />
        <ScreenLinkButton
          v-if="canDownload"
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
