<script setup lang="ts">
import type { Copy } from '@arrhub/contracts';
import { computed } from 'vue';
import { Button } from '@/components/ui/button';
import { formatBytes, formatDate } from '@/features/library/format';
import { isPending } from './file-copies';
import SaveFileButton from './SaveFileButton.vue';

/** One smaller copy: how far it has got, then a way to save it. */
const props = defineProps<{
  copy: Copy;
  /** Asks again for a ready copy, for a new link. */
  renew: () => Promise<Copy | undefined>;
}>();
const emit = defineEmits<{ cancel: []; saved: [] }>();

const percent = computed(() => Math.round(props.copy.progress * 100));

const links = computed(() => {
  const { downloadUrl, downloadExpiresAt, fileName } = props.copy;
  return downloadUrl && downloadExpiresAt
    ? { downloadUrl, fileName, expiresAt: downloadExpiresAt }
    : undefined;
});
const renewLinks = async () => {
  const fresh = await props.renew();
  return fresh?.downloadUrl && fresh.downloadExpiresAt
    ? {
        downloadUrl: fresh.downloadUrl,
        fileName: fresh.fileName,
        expiresAt: fresh.downloadExpiresAt,
      }
    : undefined;
};

const subtitleNotes = {
  none: '',
  track: ', subtitles you can turn off',
  burned: ', subtitles burned in',
};

const status = computed(() => {
  const { copy } = props;
  switch (copy.status) {
    case 'queued':
      return 'Waiting for another copy to finish';
    case 'converting':
      return `Converting, ${String(percent.value)}%`;
    case 'ready':
      return [
        `Ready, ${formatBytes(copy.sizeBytes ?? copy.estimatedSizeBytes)}`,
        copy.expiresAt && `kept until ${formatDate(copy.expiresAt.slice(0, 10))}`,
      ]
        .filter(Boolean)
        .join(', ');
    case 'failed':
      return copy.error ?? 'The copy failed';
    case 'cancelled':
      return 'Cancelled';
  }
});
</script>

<template>
  <li class="flex flex-col gap-2 rounded-lg border p-3" :data-copy="copy.id">
    <div class="flex flex-col gap-0.5">
      <span class="font-medium"> {{ copy.height }}p copy{{ subtitleNotes[copy.subtitles] }} </span>
      <span
        class="text-sm"
        :class="copy.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'"
        data-testid="copy-status"
        aria-live="polite"
      >
        {{ status }}
      </span>
    </div>
    <div
      v-if="isPending(copy)"
      class="h-2 overflow-hidden rounded-full bg-muted"
      role="progressbar"
      :aria-valuenow="percent"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-label="`${copy.height}p copy`"
    >
      <div class="h-full bg-primary transition-[width]" :style="{ width: `${percent}%` }" />
    </div>
    <div class="flex flex-col gap-2 sm:flex-row">
      <SaveFileButton
        v-if="links"
        :links
        :renew="renewLinks"
        label="Save the smaller copy"
        size="lg"
        class="h-11 sm:h-10"
        @saved="emit('saved')"
      />
      <Button variant="outline" size="lg" class="h-11 sm:h-10" @click="emit('cancel')">
        {{ isPending(copy) ? 'Cancel' : 'Remove' }}
      </Button>
    </div>
  </li>
</template>
