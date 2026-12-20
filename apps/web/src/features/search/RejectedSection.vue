<script setup lang="ts">
import { ChevronRightIcon } from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import ReleaseCards from './ReleaseCards.vue';
import ReleaseTable from './ReleaseTable.vue';
import type { RejectedGroup, ReleaseRow } from './releases';

/** Rejected releases, one closed group for each reason. */
defineProps<{ groups: RejectedGroup[]; grabbed: ReadonlySet<string> }>();
const emit = defineEmits<{ grab: [row: ReleaseRow] }>();

const wide = useMediaQuery('(min-width: 1024px)');
</script>

<template>
  <section class="flex flex-col gap-2" aria-labelledby="rejected-heading">
    <h2
      id="rejected-heading"
      class="text-xs font-bold tracking-wider text-faint-foreground uppercase"
    >
      Rejected
    </h2>
    <Collapsible
      v-for="group in groups"
      :key="group.code"
      v-slot="{ open }"
      class="rounded-xl bg-card ring-1 ring-foreground/10"
    >
      <CollapsibleTrigger
        class="flex min-h-11 w-full items-center gap-2 rounded-xl px-4 text-left text-sm font-medium hover:bg-accent"
      >
        <ChevronRightIcon
          class="size-4 shrink-0 transition-transform"
          :class="open && 'rotate-90'"
          aria-hidden="true"
        />
        <span class="flex-1">{{ group.label }}</span>
        <span class="text-muted-foreground tabular-nums">{{ group.rows.length }}</span>
      </CollapsibleTrigger>
      <CollapsibleContent class="px-2 pb-2 lg:px-2">
        <ReleaseTable v-if="wide" :rows="group.rows" :grabbed @grab="(row) => emit('grab', row)" />
        <ReleaseCards v-else :rows="group.rows" :grabbed @grab="(row) => emit('grab', row)" />
      </CollapsibleContent>
    </Collapsible>
  </section>
</template>
