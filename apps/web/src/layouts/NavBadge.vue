<script setup lang="ts">
defineProps<{ count: number }>();
</script>

<template>
  <span
    v-if="count > 0"
    class="flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[11px] leading-none font-bold text-primary-foreground tabular-nums"
  >
    {{ count > 99 ? '99+' : count }}
  </span>
</template>
