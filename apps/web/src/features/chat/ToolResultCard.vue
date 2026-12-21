<script setup lang="ts">
import { CircleAlertIcon, CircleCheckIcon, WrenchIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Spinner } from '@/components/ui/spinner';
import CandidateChip from './CandidateChip.vue';
import FoundTitlesCard from './FoundTitlesCard.vue';
import ReleaseListCard from './ReleaseListCard.vue';
import TitleListCard from './TitleListCard.vue';
import { toolLabel, toolView } from './tool-cards';
import type { ToolItem } from './transcript';

/** One tool the AI used: what it is doing while it runs, then its result as a compact card. */
const props = defineProps<{ item: ToolItem; turnRunning: boolean }>();

const view = computed(() =>
  props.item.result === undefined ? undefined : toolView(props.item.result.content),
);
const state = computed(() => {
  if (props.item.result) return props.item.result.isError ? 'error' : 'done';
  return props.turnRunning ? 'running' : 'unfinished';
});
</script>

<template>
  <article
    class="flex flex-col gap-2 rounded-xl bg-card p-3 text-sm ring-1 ring-foreground/10"
    data-testid="tool-card"
    :data-tool="item.tool"
    :data-state="state"
    :aria-busy="state === 'running'"
  >
    <header class="flex items-center gap-2 text-xs text-muted-foreground">
      <Spinner v-if="state === 'running'" />
      <CircleAlertIcon
        v-else-if="state === 'error'"
        class="size-3.5 text-destructive"
        aria-hidden="true"
      />
      <CircleCheckIcon
        v-else-if="state === 'done'"
        class="size-3.5 text-brand"
        aria-hidden="true"
      />
      <WrenchIcon v-else class="size-3.5" aria-hidden="true" />
      <span class="font-medium">{{ toolLabel(item.tool) }}</span>
      <span v-if="state === 'unfinished'">: no result</span>
    </header>

    <template v-if="view && item.result">
      <p v-if="item.result.isError" class="text-destructive" data-testid="tool-error">
        {{ item.result.content }}
      </p>
      <TitleListCard
        v-else-if="view.card.type === 'titles'"
        :titles="view.card.titles"
        :total="view.card.total"
      />
      <ReleaseListCard v-else-if="view.card.type === 'releases'" :releases="view.card.releases" />
      <p v-else-if="view.card.type === 'grabbed'" class="flex flex-col" data-testid="grabbed">
        <span class="text-brand">Grabbed, and on its way to the download client.</span>
        <span v-if="view.card.name" class="text-[13px] font-medium break-all">
          {{ view.card.name }}
        </span>
      </p>
      <TitleListCard v-else-if="view.card.type === 'added'" :titles="[view.card.title]" />
      <FoundTitlesCard
        v-else-if="view.card.type === 'found'"
        :anime="view.card.anime"
        :candidates="view.card.candidates"
      />
      <p v-else class="whitespace-pre-wrap text-muted-foreground" data-testid="tool-text">
        {{ view.card.text }}
      </p>

      <ul v-if="view.handles.length > 0" class="flex flex-col gap-1.5" aria-label="Candidates">
        <li v-for="handle in view.handles" :key="handle">
          <CandidateChip :candidate="{ handle }" />
        </li>
      </ul>
    </template>
  </article>
</template>
