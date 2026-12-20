<script setup lang="ts">
import { computed } from 'vue';
import { formatSize, isOverLimit, type ReleaseRow } from './releases';

/** The size, and how it compares with the most the quality profile allows. */
const props = defineProps<{ row: Pick<ReleaseRow, 'sizeBytes' | 'maxSizeBytes'> }>();

const over = computed(() => isOverLimit(props.row));
const limit = computed(() =>
  props.row.maxSizeBytes === undefined ? undefined : formatSize(props.row.maxSizeBytes),
);
const share = computed(() =>
  props.row.maxSizeBytes ? Math.min(1, props.row.sizeBytes / props.row.maxSizeBytes) : 0,
);
</script>

<template>
  <span class="inline-flex flex-col gap-1">
    <span :class="over && 'font-medium text-warning'">
      {{ formatSize(row.sizeBytes) }}
      <span v-if="limit" class="text-xs font-normal" :class="!over && 'text-faint-foreground'">
        {{ over ? `over ${limit} limit` : `of ${limit}` }}
      </span>
    </span>
    <span
      v-if="limit"
      class="block h-1 w-full max-w-24 overflow-hidden rounded-full bg-secondary"
      aria-hidden="true"
    >
      <span
        class="block h-full rounded-full"
        :class="over ? 'bg-warning' : 'bg-primary'"
        :style="{ width: `${String(Math.round(share * 100))}%` }"
      />
    </span>
  </span>
</template>
