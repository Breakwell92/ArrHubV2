<script setup lang="ts">
import { SparklesIcon } from '@lucide/vue';
import { type PickReason, pickedByLabels } from './verdict';

/** Who picked a release, and why, such as the AI model's one-line reason. */
defineProps<{ pick: PickReason }>();
</script>

<template>
  <section
    class="flex flex-col gap-1 rounded-lg bg-primary/8 px-3 py-2"
    aria-label="Why it was picked"
    data-testid="pick-reason"
  >
    <p class="flex items-center gap-1.5 text-xs font-medium text-brand">
      <SparklesIcon class="size-3.5" aria-hidden="true" />
      {{ pick.pickedBy ? pickedByLabels[pick.pickedBy] : "V2's pick" }}
    </p>
    <p>{{ pick.reason }}</p>
  </section>
</template>
