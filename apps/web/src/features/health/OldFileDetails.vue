<script setup lang="ts">
import type { LibraryFile } from '@arrhub/contracts';
import { fileName, formatBytes, formatDate, mediaTypeLabels } from '@/features/library/format';
import { formatDateTime } from '@/features/queue/format';

/** One library file: its title, kind, size, name and when it was created. */
defineProps<{ file: LibraryFile }>();
</script>

<template>
  <div class="flex min-w-0 flex-col gap-0.5">
    <p class="flex flex-wrap items-baseline gap-x-2">
      <span class="font-medium">{{ file.titleName ?? fileName(file.path) }}</span>
      <span class="text-sm text-muted-foreground tabular-nums">
        {{ mediaTypeLabels[file.mediaType] }} · {{ formatBytes(file.sizeBytes) }}
      </span>
    </p>
    <p class="font-mono text-xs wrap-anywhere text-muted-foreground" :title="file.path">
      {{ fileName(file.path) }}
    </p>
    <p class="text-xs text-muted-foreground" :title="formatDateTime(file.createdAt)">
      Created {{ formatDate(file.createdAt) }}
      <template v-if="file.reclaimableBytes === 0 && file.sizeBytes > 0">
        · Frees nothing yet, as its torrent still shares the data
      </template>
    </p>
  </div>
</template>
