<script setup lang="ts">
import type { LibraryTitleDetail } from '@arrhub/contracts';
import { DownloadIcon, PlayIcon, SearchIcon, SparklesIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Button, type ButtonVariants } from '@/components/ui/button';
import { screenLinks } from './links';
import ScreenLinkButton from './ScreenLinkButton.vue';
import { canDownload, isAdmin } from '@/stores/session';

/** Search, and for a film with a file, play and download. Episodes have their own in the list. */
const props = defineProps<{
  title: LibraryTitleDetail;
  searching: 'idle' | 'busy' | 'started';
  /** Two even columns of big buttons, for a phone. */
  stacked?: boolean;
}>();
const emit = defineEmits<{ searchAutomatically: [] }>();

const filmFile = computed(() =>
  props.title.mediaType === 'film' ? props.title.files[0] : undefined,
);
const size = computed((): ButtonVariants['size'] => (props.stacked ? 'lg' : 'default'));
</script>

<template>
  <div :class="stacked ? 'grid grid-cols-2 gap-2' : 'flex flex-wrap gap-2'">
    <ScreenLinkButton
      v-if="isAdmin"
      :to="screenLinks.search({ titleId: title.id })"
      :label="stacked ? 'Search' : 'Interactive search'"
      :icon="SearchIcon"
      :size
    />
    <Button
      v-if="isAdmin"
      variant="outline"
      :size
      :disabled="searching !== 'idle'"
      @click="emit('searchAutomatically')"
    >
      <SparklesIcon data-icon="inline-start" />
      {{ searching === 'started' ? 'Searching' : stacked ? 'Auto search' : 'Search automatically' }}
    </Button>
    <template v-if="filmFile">
      <ScreenLinkButton
        :to="screenLinks.play(filmFile.id)"
        label="Play"
        :icon="PlayIcon"
        variant="secondary"
        :size
      />
      <ScreenLinkButton
        v-if="canDownload"
        :to="screenLinks.download(filmFile.id)"
        label="Download"
        :icon="DownloadIcon"
        variant="outline"
        :size
      />
    </template>
    <!-- What only one kind of title has, such as playing an album. -->
    <slot :size />
  </div>
</template>
