<script setup lang="ts">
import { BellIcon } from '@lucide/vue';
import ScreenPlaceholder from '@/layouts/ScreenPlaceholder.vue';
</script>

<template>
  <ScreenPlaceholder
    title="Needs attention"
    :icon="BellIcon"
    description="Choices that need you will be here."
  />
</template>
