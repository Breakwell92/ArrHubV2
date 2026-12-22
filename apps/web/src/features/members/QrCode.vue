<script setup lang="ts">
import { encode } from 'uqr';
import { computed } from 'vue';

/** A QR code, always dark on white with a margin, as cameras need. */
const props = defineProps<{ value: string; label: string }>();

const code = computed(() => encode(props.value, { ecc: 'M', border: 4 }));
/** One square for each dark module. */
const path = computed(() =>
  code.value.data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${String(x)} ${String(y)}h1v1h-1z` : '')))
    .join(''),
);
</script>

<template>
  <svg
    role="img"
    :aria-label="label"
    :viewBox="`0 0 ${code.size} ${code.size}`"
    shape-rendering="crispEdges"
    class="rounded-lg"
  >
    <rect width="100%" height="100%" fill="#fff" />
    <path :d="path" fill="#000" />
  </svg>
</template>
