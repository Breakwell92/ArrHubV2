<script setup lang="ts">
import { RouterLink } from 'vue-router';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import PosterImage from '@/features/library/PosterImage.vue';
import { toneText } from './format';
import ProgressBar from './ProgressBar.vue';
import QueueActions from './QueueActions.vue';
import type { QueueRow } from './rows';
import type { QueueAction } from './status';

/** Downloads as a table, for a wide screen. */
defineProps<{ rows: QueueRow[] }>();
const emit = defineEmits<{ action: [row: QueueRow, action: QueueAction] }>();
</script>

<template>
  <Table class="table-fixed" aria-label="Downloads">
    <TableHeader>
      <TableRow class="text-xs text-faint-foreground">
        <TableHead>Download</TableHead>
        <TableHead class="w-52">Status</TableHead>
        <TableHead class="w-44">Progress</TableHead>
        <TableHead class="w-40">Size</TableHead>
        <TableHead class="w-44">Speed</TableHead>
        <TableHead class="w-14"><span class="sr-only">Actions</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="row in rows" :key="row.item.id" :data-download="row.item.id">
        <TableCell class="whitespace-normal">
          <RouterLink
            :to="`/library/${row.item.titleId}`"
            class="group flex items-center gap-3 rounded-md py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <PosterImage :src="row.posterUrl" class="w-9 shrink-0 rounded-sm" />
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="truncate font-medium group-hover:underline">
                {{ row.item.titleName }}
              </span>
              <span class="text-xs break-all text-muted-foreground">
                {{ row.item.torrentName }}
              </span>
            </span>
          </RouterLink>
        </TableCell>
        <TableCell class="whitespace-normal">
          <div class="flex flex-col gap-0.5">
            <span class="font-semibold" :class="toneText[row.status.tone]" data-testid="status">
              {{ row.status.label }}
            </span>
            <span v-if="row.status.note" class="text-xs break-words text-muted-foreground">
              {{ row.status.note }}
            </span>
          </div>
        </TableCell>
        <TableCell>
          <div class="flex items-center gap-2">
            <ProgressBar
              :progress="row.item.progress"
              :tone="row.status.tone"
              :label="`${row.item.titleName} progress`"
            />
            <span class="w-10 text-right text-xs tabular-nums" data-testid="percent">
              {{ row.percent }}
            </span>
          </div>
        </TableCell>
        <TableCell class="text-xs tabular-nums">{{ row.size }}</TableCell>
        <TableCell class="text-xs tabular-nums text-muted-foreground" data-testid="speed">
          {{ row.speed ?? '—' }}
        </TableCell>
        <TableCell class="text-right">
          <QueueActions :item="row.item" @choose="emit('action', row, $event)" />
        </TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
