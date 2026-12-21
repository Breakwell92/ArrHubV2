<script setup lang="ts">
import type { FileSubtitles, MediaFileId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { CaptionsIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { subtitleSummary } from './subtitles';

/**
 * Searches OpenSubtitles for one file's English subtitles, and says how it went. Without a key the
 * button is greyed out and says why.
 */
const props = defineProps<{
  fileId: MediaFileId;
  subtitles?: FileSubtitles;
  /** False until the server has an OpenSubtitles key and account. */
  enabled: boolean;
  /** Why it is off, such as "Subtitles need an OpenSubtitles key". */
  disabledReason?: string;
}>();

const emit = defineEmits<{ found: [subtitles: FileSubtitles] }>();

const searching = shallowRef(false);
const error = shallowRef<string>();

const summary = computed(
  () => error.value ?? (props.subtitles ? subtitleSummary(props.subtitles) : undefined),
);

const failed = computed(
  () => error.value !== undefined || props.subtitles?.search?.status === 'failed',
);

const find = async () => {
  searching.value = true;
  error.value = undefined;
  try {
    emit('found', await api.subtitles.find({ params: { fileId: props.fileId } }));
  } catch (reason) {
    error.value =
      reason instanceof ApiError ? reason.message : "The server couldn't be reached. Try again.";
  } finally {
    searching.value = false;
  }
};
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
    <Button
      variant="outline"
      size="sm"
      class="h-11 md:h-8"
      :disabled="!enabled || searching"
      :title="enabled ? undefined : disabledReason"
      @click="find"
    >
      <Spinner v-if="searching" data-icon="inline-start" />
      <CaptionsIcon v-else data-icon="inline-start" aria-hidden="true" />
      {{ searching ? 'Finding subtitles' : 'Find subtitles' }}
    </Button>
    <span
      v-if="summary"
      role="status"
      class="text-xs"
      :class="failed ? 'text-destructive' : 'text-muted-foreground'"
    >
      {{ summary }}
    </span>
  </div>
</template>
