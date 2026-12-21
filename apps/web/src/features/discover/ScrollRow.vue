<script setup lang="ts">
import { useId } from 'vue';

/** A heading and a row of cards that scrolls sideways, as Discover's rows do. Cards are `<li>`. */
defineProps<{ heading: string }>();
const headingId = useId();
</script>

<template>
  <section class="flex flex-col gap-2.5" :aria-labelledby="headingId">
    <h2 :id="headingId" class="text-base font-semibold">{{ heading }}</h2>
    <ul
      class="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 pb-2 [scrollbar-width:thin] md:-mx-8 md:scroll-px-8 md:gap-4 md:px-8"
      :aria-label="heading"
    >
      <slot />
    </ul>
  </section>
</template>
