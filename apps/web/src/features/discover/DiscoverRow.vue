<script setup lang="ts">
import type { MetadataResult } from '@arrhub/contracts';
import { useIntersectionObserver } from '@vueuse/core';
import { shallowRef, useId, useTemplateRef } from 'vue';
import { Skeleton } from '@/components/ui/skeleton';
import DiscoverCard from './DiscoverCard.vue';
import { keyOf } from './discover-store';

/**
 * One row of posters that scrolls sideways and snaps to each one. Its cards are put in when the
 * row comes near the screen, in a space already the right size, so nothing below it moves.
 */
defineProps<{ heading: string; items: MetadataResult[] }>();
const emit = defineEmits<{ open: [result: MetadataResult] }>();

const headingId = useId();
const section = useTemplateRef('section');
const near = shallowRef(false);
const { isSupported, stop } = useIntersectionObserver(
  section,
  ([entry]) => {
    if (!entry?.isIntersecting) return;
    near.value = true;
    stop();
  },
  { rootMargin: '300px 0px' },
);
if (!isSupported.value) near.value = true;
</script>

<template>
  <section ref="section" class="flex flex-col gap-2.5" :aria-labelledby="headingId">
    <h2 :id="headingId" class="text-base font-semibold">
      <slot name="heading">{{ heading }}</slot>
    </h2>
    <ul
      class="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 pb-2 [scrollbar-width:thin] md:-mx-8 md:scroll-px-8 md:gap-4 md:px-8"
      :aria-label="heading"
      :aria-busy="!near || undefined"
    >
      <template v-if="near">
        <DiscoverCard
          v-for="result in items"
          :key="keyOf(result)"
          :result
          @open="emit('open', $event)"
        />
      </template>
      <template v-else>
        <li
          v-for="index in 6"
          :key="index"
          class="flex w-30 shrink-0 flex-col gap-1.5 md:w-36"
          aria-hidden="true"
        >
          <Skeleton class="aspect-2/3 w-full" />
          <div class="flex h-10 flex-col justify-center gap-1.5 px-0.5">
            <Skeleton class="h-3 w-4/5" />
            <Skeleton class="h-2.5 w-1/2" />
          </div>
        </li>
      </template>
    </ul>
  </section>
</template>
