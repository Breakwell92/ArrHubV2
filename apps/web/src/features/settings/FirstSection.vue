<script setup lang="ts">
import { computed } from 'vue';
import { settingsSections } from '@/app/features';
import { may } from '@/stores/session';

/** The first section this person may see, beside the list on a wide screen. */
const section = computed(() => settingsSections.find(({ access }) => may(access)));
</script>

<template>
  <component :is="section.component" v-if="section" />
</template>
