<script setup lang="ts">
import { cn } from 'cn';
import type { HTMLAttributes } from 'vue';
import { formatPercent, type Tone, toneFill } from './format';

/** How far a download is, coloured by its state. */
defineProps<{ progress: number; tone: Tone; label: string; class?: HTMLAttributes['class'] }>();
</script>

<template>
  <span
    role="progressbar"
    :aria-label="label"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="Math.floor(progress * 100)"
    :aria-valuetext="formatPercent(progress)"
    :class="cn('block h-1.5 w-full overflow-hidden rounded-full bg-secondary', $props.class)"
  >
    <span
      class="block h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none"
      :class="toneFill[tone]"
      :style="{ width: `${String(progress * 100)}%` }"
    />
  </span>
</template>
