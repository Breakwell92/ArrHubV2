<script setup lang="ts">
import { RouterLink } from 'vue-router';
import PosterImage from '@/features/library/PosterImage.vue';
import { toneText } from './format';
import ProgressBar from './ProgressBar.vue';
import QueueActions from './QueueActions.vue';
import type { QueueRow } from './rows';
import type { QueueAction } from './status';

/** Downloads as cards, for a phone. */
defineProps<{ rows: QueueRow[] }>();
const emit = defineEmits<{ action: [row: QueueRow, action: QueueAction] }>();
</script>

<template>
  <ul class="flex flex-col gap-3" aria-label="Downloads">
    <li
      v-for="row in rows"
      :key="row.item.id"
      class="flex flex-col gap-2.5 rounded-xl bg-card p-3 text-sm ring-1 ring-foreground/10"
      :data-download="row.item.id"
    >
      <div class="flex items-start gap-1">
        <RouterLink
          :to="`/library/${row.item.titleId}`"
          class="flex min-w-0 flex-1 gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <PosterImage :src="row.posterUrl" class="w-11 shrink-0 rounded-sm" />
          <span class="flex min-w-0 flex-col gap-0.5 py-0.5">
            <span class="truncate font-medium">{{ row.item.titleName }}</span>
            <span class="line-clamp-2 text-xs break-all text-muted-foreground">
              {{ row.item.torrentName }}
            </span>
          </span>
        </RouterLink>
        <QueueActions :item="row.item" @choose="emit('action', row, $event)" />
      </div>

      <ProgressBar
        :progress="row.item.progress"
        :tone="row.status.tone"
        :label="`${row.item.titleName} progress`"
      />

      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span class="font-semibold" :class="toneText[row.status.tone]" data-testid="status">
          {{ row.status.label }}
        </span>
        <span class="tabular-nums" data-testid="percent">{{ row.percent }}</span>
        <span class="tabular-nums">{{ row.size }}</span>
        <span v-if="row.speed" class="tabular-nums" data-testid="speed">{{ row.speed }}</span>
      </div>
      <p v-if="row.status.note" class="text-xs break-words" :class="toneText[row.status.tone]">
        {{ row.status.note }}
      </p>
    </li>
  </ul>
</template>
