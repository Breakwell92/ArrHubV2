<script setup lang="ts">
import { DownloadIcon } from '@lucide/vue';
import ScreenPlaceholder from '@/layouts/ScreenPlaceholder.vue';
</script>

<template>
  <ScreenPlaceholder
    title="Queue"
    :icon="DownloadIcon"
    description="Downloads and their progress will be here."
  />
</template>
