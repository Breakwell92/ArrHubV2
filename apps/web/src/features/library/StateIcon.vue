<script setup lang="ts">
import type { LibraryTitle } from '@arrhub/contracts';
import { computed } from 'vue';
import { titleStateOf, titleStates } from './title-state';

/** A title's state as a small icon. Say its label beside it, for people who can't see it. */
const props = defineProps<{ title: LibraryTitle }>();

const state = computed(() => titleStates[titleStateOf(props.title)]);
</script>

<template>
  <span :title="state.label" class="flex shrink-0">
    <component :is="state.icon" class="size-4" :class="state.class" aria-hidden="true" />
  </span>
</template>
