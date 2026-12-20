<script setup lang="ts">
import { SearchIcon } from '@lucide/vue';
import ScreenPlaceholder from '@/layouts/ScreenPlaceholder.vue';
</script>

<template>
  <ScreenPlaceholder
    title="Search"
    :icon="SearchIcon"
    description="Searching for a title's releases will be here."
  />
</template>
