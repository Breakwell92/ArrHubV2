<script setup lang="ts">
import ScreenPage from '@/layouts/ScreenPage.vue';
import CleanupCard from './CleanupCard.vue';
import DiskSpaceCard from './DiskSpaceCard.vue';
import IndexerHealthCard from './IndexerHealthCard.vue';

/**
 * System health at a glance: indexers, disk space and what could go to free it. Indexer and disk
 * changes arrive as `indexer_health` and `disk_space` events, after which the cards load again.
 */
</script>

<template>
  <ScreenPage title="Health">
    <div class="grid gap-4 lg:grid-cols-2 lg:items-start">
      <div class="flex flex-col gap-4">
        <DiskSpaceCard />
        <CleanupCard />
      </div>
      <IndexerHealthCard />
    </div>
  </ScreenPage>
</template>
