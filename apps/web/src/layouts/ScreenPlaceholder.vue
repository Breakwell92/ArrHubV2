<script setup lang="ts">
import type { Component } from 'vue';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import ScreenPage from './ScreenPage.vue';

/** Stands in for a screen until its ticket is built. Delete it with the last one. */
defineProps<{ title: string; icon: Component; description: string }>();
</script>

<template>
  <ScreenPage :title>
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon"><component :is="icon" /></EmptyMedia>
        <EmptyTitle>Not built yet</EmptyTitle>
        <EmptyDescription>{{ description }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </ScreenPage>
</template>
