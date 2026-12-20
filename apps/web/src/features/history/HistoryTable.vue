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
import { formatAgo, formatDateTime, toneFill, toneText } from '@/features/queue/format';
import type { HistoryRow } from './rows';

/** What happened, as a table for a wide screen. */
defineProps<{ rows: HistoryRow[]; now: number }>();
</script>

<template>
  <Table class="table-fixed" aria-label="History">
    <TableHeader>
      <TableRow class="text-xs text-faint-foreground">
        <TableHead class="w-28">When</TableHead>
        <TableHead class="w-72">Title</TableHead>
        <TableHead class="w-52">What happened</TableHead>
        <TableHead>Details</TableHead>
        <TableHead class="w-14"><span class="sr-only">Search</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="row in rows" :key="row.entry.id" :data-history="row.entry.id">
        <TableCell class="text-xs text-muted-foreground">
          <time :datetime="row.entry.createdAt" :title="formatDateTime(row.entry.createdAt)">
            {{ formatAgo(row.entry.createdAt, now) }}
          </time>
        </TableCell>
        <TableCell>
          <RouterLink
            :to="`/library/${row.entry.titleId}`"
            class="group flex items-center gap-3 rounded-md py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <PosterImage :src="row.posterUrl" class="w-8 shrink-0 rounded-sm" />
            <span class="truncate font-medium group-hover:underline">
              {{ row.entry.titleName }}
            </span>
          </RouterLink>
        </TableCell>
        <TableCell>
          <span class="flex items-center gap-1.5 font-semibold" :class="toneText[row.type.tone]">
            <span class="size-1.5 shrink-0 rounded-full" :class="toneFill[row.type.tone]" />
            {{ row.type.label }}
          </span>
        </TableCell>
        <TableCell class="whitespace-normal break-words text-muted-foreground" data-testid="reason">
          {{ row.entry.message }}
        </TableCell>
        <TableCell class="text-right">
          <Button v-if="row.searchable" variant="ghost" size="icon" as-child>
            <RouterLink
              :to="{ path: '/search', query: { titleId: row.entry.titleId } }"
              :aria-label="`Search for another release of ${row.entry.titleName}`"
              :title="`Search for another release of ${row.entry.titleName}`"
            >
              <SearchIcon />
            </RouterLink>
          </Button>
        </TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
