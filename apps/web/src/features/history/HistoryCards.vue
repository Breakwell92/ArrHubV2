<script setup lang="ts">
import { SearchIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import PosterImage from '@/features/library/PosterImage.vue';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import HistorySteps from './HistorySteps.vue';
import type { HistoryRow } from './rows';

/** What happened to each release, as cards for a phone. */
defineProps<{
  rows: HistoryRow[];
  posters: ReadonlyMap<string, string | undefined>;
  now: number;
}>();
</script>

<template>
  <ul class="flex flex-col gap-3" aria-label="History">
    <li
      v-for="row in rows"
      :key="row.key"
      class="flex flex-col gap-2 rounded-xl bg-card p-3 text-sm ring-1 ring-foreground/10"
      :data-history="row.latest.id"
    >
      <RouterLink
        :to="`/library/${row.latest.titleId}`"
        class="flex min-w-0 gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <PosterImage :src="posters.get(row.latest.titleId)" class="w-11 shrink-0 rounded-sm" />
        <div class="flex min-w-0 flex-1 flex-col gap-1.5 py-0.5">
          <div class="flex items-baseline gap-2">
            <span class="truncate font-medium">{{ row.latest.titleName }}</span>
            <span v-if="row.episode" class="shrink-0 text-xs text-muted-foreground">
              {{ row.episode }}
            </span>
            <time
              class="ml-auto shrink-0 text-xs text-muted-foreground"
              :datetime="row.latest.createdAt"
              :title="formatDateTime(row.latest.createdAt)"
            >
              {{ formatAgo(row.latest.createdAt, now) }}
            </time>
          </div>
          <HistorySteps :steps="row.steps" class="text-xs" />
        </div>
      </RouterLink>
      <Button v-if="row.searchable" variant="outline" size="sm" class="self-start" as-child>
        <RouterLink :to="{ path: '/search', query: { titleId: row.latest.titleId } }">
          <SearchIcon data-icon="inline-start" />
          Search for another
        </RouterLink>
      </Button>
    </li>
  </ul>
</template>
