<script setup lang="ts">
import { ChevronLeftIcon } from '@lucide/vue';
import { useRouter } from 'vue-router';
import { Button } from '@/components/ui/button';

/**
 * A screen opened from a title, with a way back above its heading. Back goes to wherever it was
 * opened from, or to the library when it was opened from a link.
 */
defineProps<{ title: string }>();

const router = useRouter();
const goBack = () => {
  const state = window.history.state as { back?: unknown } | null;
  if (typeof state?.back === 'string') router.back();
  else void router.push('/library');
};
</script>

<template>
  <div
    class="flex flex-1 flex-col gap-4 px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-6 md:gap-5 md:px-8 md:pt-5 md:pb-8"
  >
    <div>
      <Button variant="ghost" class="-ml-2.5 text-muted-foreground" @click="goBack">
        <ChevronLeftIcon data-icon="inline-start" />
        Back
      </Button>
    </div>
    <h1 class="text-[22px] leading-tight font-bold break-words md:text-2xl">{{ title }}</h1>
    <slot />
  </div>
</template>
