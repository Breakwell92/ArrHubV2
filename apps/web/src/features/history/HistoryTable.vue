<script setup lang="ts">
import { SearchIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import PosterImage from '@/features/library/PosterImage.vue';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import HistorySteps from './HistorySteps.vue';
import type { HistoryRow } from './rows';

/** What happened to each release, as a table for a wide screen. */
defineProps<{
  rows: HistoryRow[];
  posters: ReadonlyMap<string, string | undefined>;
  now: number;
}>();
</script>

<template>
  <Table class="table-fixed" aria-label="History">
    <TableHeader>
      <TableRow class="text-xs text-faint-foreground">
        <TableHead class="w-28">When</TableHead>
        <TableHead>Title</TableHead>
        <TableHead>What happened</TableHead>
        <TableHead class="w-14"><span class="sr-only">Search</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="row in rows" :key="row.key" :data-history="row.latest.id">
        <TableCell class="text-xs text-muted-foreground">
          <time :datetime="row.latest.createdAt" :title="formatDateTime(row.latest.createdAt)">
            {{ formatAgo(row.latest.createdAt, now) }}
          </time>
        </TableCell>
        <TableCell>
          <RouterLink
            :to="`/library/${row.latest.titleId}`"
            class="group flex items-center gap-3 rounded-md py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <PosterImage :src="posters.get(row.latest.titleId)" class="w-8 shrink-0 rounded-sm" />
            <span class="truncate font-medium group-hover:underline">
              {{ row.latest.titleName }}
            </span>
            <span v-if="row.episode" class="shrink-0 text-xs text-muted-foreground">
              {{ row.episode }}
            </span>
          </RouterLink>
        </TableCell>
        <TableCell class="whitespace-normal">
          <HistorySteps :steps="row.steps" />
        </TableCell>
        <TableCell class="text-right">
          <Button v-if="row.searchable" variant="ghost" size="icon" as-child>
            <RouterLink
              :to="{ path: '/search', query: { titleId: row.latest.titleId } }"
              :aria-label="`Search for another release of ${row.latest.titleName}`"
              :title="`Search for another release of ${row.latest.titleName}`"
            >
              <SearchIcon />
            </RouterLink>
          </Button>
        </TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
