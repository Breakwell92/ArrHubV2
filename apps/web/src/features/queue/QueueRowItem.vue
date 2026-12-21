<script setup lang="ts">
import { ChevronDownIcon } from '@lucide/vue';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import VerdictBadge from '@/features/language-verdict/VerdictBadge.vue';
import { toneText } from './format';
import ProgressBar from './ProgressBar.vue';
import QueueDetails from './QueueDetails.vue';
import type { QueueRow } from './rows';
import type { QueueAction } from './status';

/**
 * One download: a compact row with its progress, time left and speed, that opens a drawer under
 * it with the rest. The row is a button, and says whether its drawer is open.
 */
defineProps<{ row: QueueRow }>();
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ action: [action: QueueAction]; retry: [] }>();
</script>

<template>
  <Collapsible v-model:open="open" :unmount-on-hide="false" as-child>
    <li :data-download="row.item.id" class="group/row">
      <CollapsibleTrigger
        class="flex min-h-11 w-full items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset md:py-2"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-2 md:flex-row md:items-center md:gap-6">
          <span class="flex min-w-0 items-baseline gap-2 md:flex-1">
            <span class="truncate text-sm font-medium" data-testid="title">
              {{ row.item.titleName }}
            </span>
            <span
              v-if="row.episode"
              class="shrink-0 text-xs text-muted-foreground tabular-nums"
              data-testid="episode"
            >
              {{ row.episode }}
            </span>
            <span
              v-if="row.marker"
              class="ml-auto shrink-0 text-xs font-semibold"
              :class="toneText[row.marker.tone]"
              data-testid="status"
            >
              {{ row.marker.label }}
            </span>
          </span>
          <span
            class="flex items-center gap-3 text-xs text-muted-foreground tabular-nums md:w-104 md:shrink-0"
          >
            <VerdictBadge
              v-if="row.verdict"
              :verdict="row.verdict"
              :match="row.languageMatch"
              compact
            />
            <ProgressBar
              class="flex-1"
              :progress="row.item.progress"
              :tone="row.status.tone"
              :label="`${row.item.titleName} progress`"
            />
            <span class="sr-only">{{ row.percent }} done</span>
            <span
              class="shrink-0 text-right whitespace-nowrap empty:hidden md:w-22 md:empty:block"
              data-testid="eta"
            >
              {{ row.eta }}
            </span>
            <span
              class="shrink-0 text-right whitespace-nowrap text-foreground empty:hidden md:w-18 md:empty:block"
              data-testid="speed"
            >
              {{ row.speed }}
            </span>
          </span>
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/row:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent
        class="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none"
        data-testid="details"
      >
        <QueueDetails :row @action="emit('action', $event)" @retry="emit('retry')" />
      </CollapsibleContent>
    </li>
  </Collapsible>
</template>
