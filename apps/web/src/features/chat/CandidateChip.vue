<script setup lang="ts">
import { computed, watch } from 'vue';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useCandidateNames } from './candidate-names';
import type { CandidateRef } from './tool-cards';

/**
 * A film or series the AI found, which it knows only by a handle. The name beside it is looked up
 * for the screen alone, and is never sent back to the chat.
 */
const props = defineProps<{ candidate: CandidateRef }>();

const { load, nameOf } = useCandidateNames();
watch(
  () => props.candidate.handle,
  (handle) => {
    load([handle]);
  },
  { immediate: true },
);

const name = computed(() => nameOf(props.candidate.handle));
const label = computed(() => {
  const found = name.value;
  if (found === undefined) return undefined;
  if (found === 'expired') return 'No longer known';
  return found.year === undefined ? found.title : `${found.title} (${String(found.year)})`;
});
const typeLabels: Record<string, string> = { film: 'Film', series: 'Series' };
const stateLabels: Record<string, string> = {
  owned: 'In your library',
  wanted: 'Wanted',
  new: 'Not in your library',
};
const details = computed(() =>
  [typeLabels[props.candidate.mediaType ?? ''], stateLabels[props.candidate.state ?? '']]
    .filter((one) => one !== undefined)
    .join(' · '),
);
</script>

<template>
  <span
    class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
    data-testid="candidate"
    :data-handle="candidate.handle"
  >
    <Badge variant="outline" class="font-mono">{{ candidate.handle }}</Badge>
    <Skeleton v-if="label === undefined" class="h-4 w-28" />
    <span
      v-else
      class="min-w-0 font-medium"
      :class="name === 'expired' && 'font-normal text-muted-foreground'"
      data-testid="candidate-name"
    >
      {{ label }}
    </span>
    <span v-if="details" class="text-xs text-muted-foreground">{{ details }}</span>
  </span>
</template>
