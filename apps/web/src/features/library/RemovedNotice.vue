<script setup lang="ts">
import { onMounted, shallowRef } from 'vue';
import { useLibraryStore } from './library-store';

/**
 * Says what was just removed, as the queue does. The text arrives after the live region is on the
 * page, so a screen reader hears it.
 */
const store = useLibraryStore();
const announcement = shallowRef('');
onMounted(() => {
  announcement.value = store.takeNotice();
});
</script>

<template>
  <p class="sr-only" aria-live="polite">{{ announcement }}</p>
  <p
    v-if="announcement"
    aria-hidden="true"
    class="rounded-lg bg-secondary px-3 py-2 text-sm"
    data-testid="announcement"
  >
    {{ announcement }}
  </p>
</template>
