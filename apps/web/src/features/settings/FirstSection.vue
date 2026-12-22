<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import { settingsSections } from '@/app/features';
import { may } from '@/stores/session';

/** The first section this person may see, beside the list on a wide screen. */
const section = computed(() => {
  const first = settingsSections.find(({ access }) => may(access));
  return first && defineAsyncComponent(first.component);
});
</script>

<template>
  <component :is="section" v-if="section" />
</template>
