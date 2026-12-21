<script setup lang="ts">
import { computed } from 'vue';
import VerdictButton from '@/features/language-verdict/VerdictButton.vue';
import type { ReleaseRow } from './releases';

/** The release's language badge, which opens why V2 thinks so. A dash until it is judged. */
const props = defineProps<{ row: ReleaseRow; compact?: boolean }>();

const pick = computed(() =>
  props.row.pickReason === undefined
    ? undefined
    : { reason: props.row.pickReason, pickedBy: props.row.pickedBy },
);
</script>

<template>
  <VerdictButton
    v-if="row.verdict"
    :verdict="row.verdict"
    :match="row.languageMatch"
    :release-name="row.name"
    :pick
    :compact
  />
  <span v-else class="text-faint-foreground" title="Not checked yet">
    —<span class="sr-only">Language not checked yet</span>
  </span>
</template>
