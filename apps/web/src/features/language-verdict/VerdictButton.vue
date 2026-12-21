<script setup lang="ts">
import type { LanguageMatch, LanguageVerdict } from '@arrhub/contracts';
import { computed } from 'vue';
import VerdictBadge from './VerdictBadge.vue';
import VerdictDrawer from './VerdictDrawer.vue';
import { describeVerdict, type PickReason } from './verdict';

/** A release's language badge that opens the "why" drawer. Big enough to touch on a phone. */
const props = defineProps<{
  verdict: LanguageVerdict;
  match?: LanguageMatch | undefined;
  releaseName: string;
  pick?: PickReason | undefined;
  compact?: boolean;
}>();

const label = computed(() => `Language: ${describeVerdict(props.verdict, props.match)}. Why?`);
</script>

<template>
  <VerdictDrawer :verdict :match :release-name :pick>
    <template #trigger>
      <button
        type="button"
        class="-my-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:my-0 lg:min-h-0"
        :aria-label="label"
      >
        <VerdictBadge :verdict :match :compact class="hover:brightness-110" />
      </button>
    </template>
  </VerdictDrawer>
</template>
