<script setup lang="ts">
import { CalendarDaysIcon } from '@lucide/vue';
import ScreenPlaceholder from '@/layouts/ScreenPlaceholder.vue';
</script>

<template>
  <ScreenPlaceholder
    title="Calendar"
    :icon="CalendarDaysIcon"
    description="Upcoming releases and episodes will be here."
  />
</template>
