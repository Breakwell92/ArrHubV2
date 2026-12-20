<script setup lang="ts">
import { SearchIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import PosterImage from '@/features/library/PosterImage.vue';
import { formatAgo, formatDateTime, toneFill, toneText } from '@/features/queue/format';
import type { HistoryRow } from './rows';

/** What happened, as cards for a phone. */
defineProps<{ rows: HistoryRow[]; now: number }>();
</script>

<template>
  <ul class="flex flex-col gap-3" aria-label="History">
    <li
      v-for="row in rows"
      :key="row.entry.id"
      class="flex flex-col gap-2 rounded-xl bg-card p-3 text-sm ring-1 ring-foreground/10"
      :data-history="row.entry.id"
    >
      <RouterLink
        :to="`/library/${row.entry.titleId}`"
        class="flex min-w-0 gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <PosterImage :src="row.posterUrl" class="w-11 shrink-0 rounded-sm" />
        <span class="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
          <span class="truncate font-medium">{{ row.entry.titleName }}</span>
          <span class="flex flex-wrap items-center gap-x-2 text-xs">
            <span class="flex items-center gap-1.5 font-semibold" :class="toneText[row.type.tone]">
              <span class="size-1.5 rounded-full" :class="toneFill[row.type.tone]" />
              {{ row.type.label }}
            </span>
            <time
              class="text-muted-foreground"
              :datetime="row.entry.createdAt"
              :title="formatDateTime(row.entry.createdAt)"
            >
              {{ formatAgo(row.entry.createdAt, now) }}
            </time>
          </span>
        </span>
      </RouterLink>
      <p class="break-words text-muted-foreground" data-testid="reason">{{ row.entry.message }}</p>
      <Button v-if="row.searchable" variant="outline" size="sm" class="self-start" as-child>
        <RouterLink :to="{ path: '/search', query: { titleId: row.entry.titleId } }">
          <SearchIcon data-icon="inline-start" />
          Search for another
        </RouterLink>
      </Button>
    </li>
  </ul>
</template>
