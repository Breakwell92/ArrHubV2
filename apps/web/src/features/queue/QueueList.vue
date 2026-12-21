<script setup lang="ts">
import { shallowRef } from 'vue';
import QueueRowItem from './QueueRowItem.vue';
import type { QueueRow } from './rows';
import type { QueueAction } from './status';

/**
 * Downloads as compact rows, on a phone and a desktop alike. One drawer is open at a time, and stays
 * open while the rows move, as each row keeps its download's id.
 */
defineProps<{ rows: QueueRow[] }>();
const emit = defineEmits<{
  action: [row: QueueRow, action: QueueAction];
  retry: [row: QueueRow];
}>();

const openId = shallowRef<string>();
const setOpen = (id: string, open: boolean) => {
  if (open) openId.value = id;
  else if (openId.value === id) openId.value = undefined;
};
</script>

<template>
  <div class="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
    <!-- Column names on a wide screen. Each row's button already says all of it. -->
    <div
      aria-hidden="true"
      class="hidden items-center gap-3 border-b border-border/60 px-3 py-2 text-xs text-faint-foreground md:flex"
    >
      <span class="flex flex-1 items-center gap-6">
        <span class="flex-1">Download</span>
        <span class="flex w-104 shrink-0 gap-3">
          <span class="flex-1">Progress</span>
          <span class="w-22 text-right">Time left</span>
          <span class="w-18 text-right">Speed</span>
        </span>
      </span>
      <span class="size-4 shrink-0" />
    </div>
    <ul class="flex flex-col divide-y divide-border/60" aria-label="Downloads">
      <QueueRowItem
        v-for="row in rows"
        :key="row.item.id"
        :row
        :open="openId === row.item.id"
        @update:open="setOpen(row.item.id, $event)"
        @action="emit('action', row, $event)"
        @retry="emit('retry', row)"
      />
    </ul>
  </div>
</template>
