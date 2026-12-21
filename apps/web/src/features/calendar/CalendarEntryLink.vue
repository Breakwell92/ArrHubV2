<script setup lang="ts">
import type { CalendarEntry } from '@arrhub/contracts';
import { ChevronRightIcon } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import { mediaTypeLabels } from '@/features/library/format';
import PosterImage from '@/features/library/PosterImage.vue';
import { entryDetail, entryLabel, entryLink, episodeCode } from './entries';
import EntryStatusBadge from './EntryStatusBadge.vue';

/**
 * One episode or film release, opening its title. `row` is the agenda's, with a poster; `card`
 * fills a week's column; `chip` is one line in a month's cell.
 */
withDefaults(
  defineProps<{
    entry: CalendarEntry;
    variant?: 'row' | 'card' | 'chip';
    posterUrl?: string | undefined;
  }>(),
  { variant: 'row', posterUrl: undefined },
);
</script>

<template>
  <RouterLink
    v-if="variant === 'row'"
    :to="entryLink(entry)"
    :aria-label="entryLabel(entry)"
    :data-entry="entry.status"
    class="flex min-h-11 items-center gap-3 rounded-md px-2 py-2 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
  >
    <PosterImage :src="posterUrl" class="w-10 shrink-0 rounded-sm" />
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="truncate font-medium">{{ entry.titleName }}</span>
      <span class="truncate text-sm text-muted-foreground">{{ entryDetail(entry) }}</span>
      <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span>{{ mediaTypeLabels[entry.mediaType] }}</span>
        <EntryStatusBadge :status="entry.status" />
      </span>
    </span>
    <ChevronRightIcon class="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
  </RouterLink>

  <RouterLink
    v-else-if="variant === 'card'"
    :to="entryLink(entry)"
    :aria-label="entryLabel(entry)"
    :data-entry="entry.status"
    class="flex flex-col gap-1.5 rounded-lg bg-card p-2.5 text-sm ring-1 ring-foreground/10 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
  >
    <span class="line-clamp-2 font-medium">{{ entry.titleName }}</span>
    <span class="line-clamp-2 text-xs text-muted-foreground">{{ entryDetail(entry) }}</span>
    <EntryStatusBadge :status="entry.status" />
  </RouterLink>

  <RouterLink
    v-else
    :to="entryLink(entry)"
    :aria-label="entryLabel(entry)"
    :title="entryLabel(entry)"
    :data-entry="entry.status"
    class="flex min-w-0 items-center gap-1 rounded-sm px-1 py-0.5 text-xs outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
  >
    <EntryStatusBadge :status="entry.status" compact />
    <span class="truncate">
      {{ entry.titleName }}
      <span v-if="entry.episode" class="text-muted-foreground">{{
        episodeCode(entry.episode)
      }}</span>
    </span>
  </RouterLink>
</template>
