<script setup lang="ts">
/** The heading and margins every screen shares. `actions` sits beside the heading. */
defineProps<{ title: string }>();
</script>

<template>
  <div
    class="flex flex-1 flex-col gap-4 px-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-4 md:gap-5.5 md:px-8 md:pt-7 md:pb-8"
  >
    <header class="flex min-h-11 items-center justify-between gap-3 md:min-h-9">
      <h1 class="min-w-0 truncate text-[22px] font-bold">{{ title }}</h1>
      <div v-if="$slots.actions" class="flex shrink-0 gap-2"><slot name="actions" /></div>
    </header>
    <slot />
  </div>
</template>
