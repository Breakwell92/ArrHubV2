<script setup lang="ts">
import { ImageOffIcon } from '@lucide/vue';
import { cn } from 'cn';
import { type HTMLAttributes, shallowRef, watch } from 'vue';
import { api } from '@/api';

/** A 2:3 poster from the server's image route, or a plain tile when there is none. */
const props = defineProps<{
  src?: string | undefined;
  alt?: string;
  eager?: boolean;
  class?: HTMLAttributes['class'];
}>();

const failed = shallowRef(false);
watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);
</script>

<template>
  <div
    :class="
      cn('relative aspect-2/3 w-full overflow-hidden rounded-md border bg-secondary', props.class)
    "
  >
    <img
      v-if="src && !failed"
      :src="api.url(src)"
      :alt="alt ?? ''"
      :loading="eager ? 'eager' : 'lazy'"
      decoding="async"
      class="size-full object-cover"
      @error="failed = true"
    />
    <div v-else class="flex size-full items-center justify-center text-faint-foreground">
      <ImageOffIcon class="size-6" aria-hidden="true" />
    </div>
    <slot />
  </div>
</template>
