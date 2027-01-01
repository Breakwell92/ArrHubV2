<script setup lang="ts">
import { CheckIcon, DownloadIcon, SparklesIcon } from '@lucide/vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import CopyMagnetButton from '@/features/library/CopyMagnetButton.vue';
import { isAdmin } from '@/stores/session';
import LanguageVerdict from './LanguageVerdict.vue';
import ReleaseSize from './ReleaseSize.vue';
import { formatAge, magnetOf, type ReleaseRow } from './releases';

/** Releases as a table, for a wide screen. The shortlist has a score column. */
defineProps<{ rows: ReleaseRow[]; grabbed: ReadonlySet<string>; scored?: boolean }>();
const emit = defineEmits<{ grab: [row: ReleaseRow] }>();
</script>

<template>
  <Table class="table-fixed">
    <TableHeader>
      <TableRow class="text-xs text-faint-foreground">
        <TableHead v-if="scored" class="w-14 text-right">Score</TableHead>
        <TableHead>Release</TableHead>
        <TableHead class="w-32">Quality</TableHead>
        <TableHead class="w-36">Size</TableHead>
        <TableHead class="w-18 text-right">Seeders</TableHead>
        <TableHead class="w-28">Indexer</TableHead>
        <TableHead class="w-24">Group</TableHead>
        <TableHead class="w-16 text-right">Age</TableHead>
        <TableHead class="w-32">Language</TableHead>
        <TableHead class="w-26"><span class="sr-only">Grab</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow
        v-for="row in rows"
        :key="row.id"
        :data-release="row.id"
        :class="row.isTop && 'bg-primary/6 hover:bg-primary/10'"
      >
        <TableCell v-if="scored" class="text-right text-base font-bold tabular-nums">
          {{ row.score }}
        </TableCell>
        <TableCell class="whitespace-normal">
          <div class="flex flex-col gap-1 py-1">
            <span class="font-medium break-words">{{ row.name }}</span>
            <span class="flex flex-wrap items-center gap-1.5 text-xs">
              <Badge v-if="row.isTop" class="bg-primary/14 text-brand">
                <SparklesIcon data-icon="inline-start" />V2's pick
              </Badge>
              <Badge v-if="row.score !== undefined && !row.meetsRequirements" variant="outline">
                Misses a requirement
              </Badge>
              <span v-if="row.pickReason" class="text-brand">{{ row.pickReason }}</span>
              <span v-else-if="row.reasons.length > 0" class="text-muted-foreground">
                {{ row.reasons.join('. ') }}
              </span>
              <span v-if="row.rejection" class="text-warning">{{ row.rejection.reason }}</span>
            </span>
          </div>
        </TableCell>
        <TableCell v-if="row.encoding" class="whitespace-normal" data-encoding>
          <span class="font-bold">{{ row.encoding }}</span>
          <span v-if="row.lossless" class="block text-xs text-brand">Lossless</span>
        </TableCell>
        <TableCell v-else class="truncate">{{ row.quality ?? '—' }}</TableCell>
        <TableCell><ReleaseSize :row /></TableCell>
        <TableCell class="text-right tabular-nums">{{ row.seeders ?? '—' }}</TableCell>
        <TableCell class="truncate">{{ row.indexerName }}</TableCell>
        <TableCell class="truncate">{{ row.group ?? '—' }}</TableCell>
        <TableCell class="text-right tabular-nums">{{ formatAge(row.publishDate) }}</TableCell>
        <TableCell><LanguageVerdict :row compact /></TableCell>
        <TableCell class="text-right">
          <div class="flex flex-col items-end gap-1.5">
            <Button
              size="sm"
              :variant="row.isTop ? 'default' : 'outline'"
              :disabled="grabbed.has(row.id)"
              :aria-label="`Grab ${row.name}`"
              @click="emit('grab', row)"
            >
              <template v-if="grabbed.has(row.id)">
                <CheckIcon data-icon="inline-start" />Grabbed
              </template>
              <template v-else><DownloadIcon data-icon="inline-start" />Grab</template>
            </Button>
            <CopyMagnetButton
              v-if="isAdmin"
              compact
              :release-name="row.name"
              :link="() => magnetOf(row.id)"
            />
          </div>
        </TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
