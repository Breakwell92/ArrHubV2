<script setup lang="ts">
import { toneFill, toneText } from '@/features/queue/format';
import type { HistoryStep } from './rows';

/** The things that happened to one release, in order. The reason for each is its tooltip. */
defineProps<{ steps: HistoryStep[] }>();
</script>

<template>
  <ul class="flex flex-wrap gap-x-4 gap-y-1" aria-label="What happened">
    <li
      v-for="step in steps"
      :key="step.entry.id"
      class="flex items-center gap-1.5 font-semibold"
      :class="toneText[step.tone]"
      :title="step.entry.message"
    >
      <span class="size-1.5 shrink-0 rounded-full" :class="toneFill[step.tone]" />
      {{ step.label }}
    </li>
  </ul>
</template>
