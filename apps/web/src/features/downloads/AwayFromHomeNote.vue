<script setup lang="ts">
import { InfoIcon } from '@lucide/vue';
import { computed } from 'vue';
import { assumedUploadBitsPerSecond, formatTransferTime } from './links';

/** What to expect from the speed away from home, and from the browser while saving. */
const props = defineProps<{
  /** The bytes to fetch, for an estimate. Leave out for none. */
  sizeBytes?: number | undefined;
  /** Adds what the browser does with a saved file. */
  saving?: boolean;
}>();

const estimate = computed(() =>
  props.sizeBytes === undefined ? undefined : formatTransferTime(props.sizeBytes),
);
const megabits = assumedUploadBitsPerSecond / 1_000_000;
</script>

<template>
  <aside
    class="flex gap-3 rounded-lg border bg-card p-3 text-sm text-muted-foreground"
    aria-label="About speed"
    data-testid="speed-note"
  >
    <InfoIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <div class="flex min-w-0 flex-col gap-1.5">
      <p>
        <span class="font-medium text-foreground">Away from home it's slower.</span>
        Over Tailscale, files come at your home internet's upload speed, which is often far below
        its download speed.
        <template v-if="estimate"> At {{ megabits }} Mbit/s this takes {{ estimate }}. </template>
      </p>
      <p v-if="saving">
        Your browser's downloads list shows the progress and can resume a dropped download. On an
        iPhone or iPad, Safari asks before saving each file and puts it in Files, under Downloads.
      </p>
    </div>
  </aside>
</template>
