<script setup lang="ts">
import type { AttentionEntry } from '@arrhub/contracts';
import { computed } from 'vue';
import VerdictButton from '@/features/language-verdict/VerdictButton.vue';
import { describeOffer, subjectView } from './items';

/**
 * The one release an item is about, such as a low-confidence pick or a download that failed its
 * language check, with its language badge that opens why. A library file that failed the scan has
 * only the badge. Nothing for an item about the server.
 */
const props = defineProps<{ item: AttentionEntry }>();

const release = computed(() => subjectView(props.item));
// The item's own verdict is the newest, such as the check on the downloaded file.
const verdict = computed(() => props.item.verdict ?? release.value?.verdict);
</script>

<template>
  <div
    v-if="release || verdict"
    class="flex flex-col gap-1.5 rounded-lg bg-secondary/60 px-3 py-2"
    data-testid="release"
  >
    <p v-if="release" class="text-xs font-medium break-all">{{ release.name }}</p>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <VerdictButton
        v-if="verdict"
        :verdict
        :match="release?.languageMatch"
        :release-name="
          release?.name ?? (item.kind === 'library_mismatch' ? 'This file' : 'This release')
        "
      />
      <span v-if="release" class="tabular-nums">{{ describeOffer(release) }}</span>
    </div>
  </div>
</template>
