<script setup lang="ts">
import { useId } from 'vue';

// v1's mark. Each copy on the page needs its own mask id.
defineProps<{ wordmark?: boolean }>();
const maskId = useId();
</script>

<template>
  <span class="flex items-center gap-1 text-brand">
    <svg class="h-10 w-12 shrink-0" viewBox="20 -10 240 200" aria-hidden="true">
      <mask :id="maskId">
        <rect x="20" y="-10" width="240" height="200" fill="white" />
        <path
          d="M140 120V4.5M140 120l100 57.7M140 120L40 177.7"
          stroke="black"
          stroke-width="14"
          stroke-linecap="round"
        />
        <circle cx="140" cy="120" r="10.5" fill="black" />
      </mask>
      <path d="M140 4.5l100 173.2H40z" fill="currentColor" :mask="`url(#${maskId})`" />
    </svg>
    <span :class="wordmark ? 'text-lg font-bold' : 'sr-only'">ArrHub</span>
  </span>
</template>
