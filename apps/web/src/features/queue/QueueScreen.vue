<script setup lang="ts">
import type { QueueItem } from '@arrhub/contracts';
import { DownloadIcon, HistoryIcon, RotateCwIcon } from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, shallowRef, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import ScreenPage from '@/layouts/ScreenPage.vue';
import { usePosterStore } from './poster-store';
import QueueCards from './QueueCards.vue';
import { useQueueStore } from './queue-store';
import QueueTable from './QueueTable.vue';
import RemoveDialog from './RemoveDialog.vue';
import { type QueueRow, toRow } from './rows';
import { type QueueAction, queueActions } from './status';

/**
 * Downloads as they happen. The server pushes each change, so nothing here polls: progress, speed,
 * time left and state come from `queue_progress`, and the import and language check after them.
 */
const store = useQueueStore();
store.keepFresh();
const posters = usePosterStore();
const wide = useMediaQuery('(min-width: 1024px)');

const items = computed(() => store.data?.items ?? []);
watch(
  items,
  (next) => {
    posters.want(next.map((item) => item.titleId));
  },
  { immediate: true },
);

const rows = computed(() =>
  items.value.map((item) =>
    toRow(item, store.checks.get(item.releaseId), posters.posters.get(item.titleId)),
  ),
);

const confirming = shallowRef<{ item: QueueItem; action: QueueAction }>();
const announcement = shallowRef('');

const choose = ({ item }: QueueRow, action: QueueAction) => {
  confirming.value = { item, action };
};
const remove = (item: QueueItem, action: QueueAction) => {
  const { blocklist, searchAgain } = queueActions[action];
  return store.remove(item.id, { blocklist, searchAgain });
};
const removed = (item: QueueItem, action: QueueAction) => {
  confirming.value = undefined;
  const done = {
    remove: 'Removed',
    blocklist: 'Removed and blocklisted',
    searchAgain: 'Removed, blocklisted and searching again for',
  };
  announcement.value = `${done[action]} ${item.titleName}`;
};
</script>

<template>
  <ScreenPage title="Queue">
    <template #actions>
      <Button variant="outline" as-child>
        <RouterLink to="/queue/history">
          <HistoryIcon data-icon="inline-start" />
          History
        </RouterLink>
      </Button>
    </template>

    <p class="sr-only" aria-live="polite">{{ announcement }}</p>
    <p
      v-if="announcement"
      aria-hidden="true"
      class="rounded-lg bg-secondary px-3 py-2 text-sm"
      data-testid="announcement"
    >
      {{ announcement }}
    </p>

    <Alert v-if="store.error !== undefined && store.data" variant="destructive">
      <AlertTitle>Couldn't refresh the queue</AlertTitle>
      <AlertDescription>What you see may be out of date.</AlertDescription>
    </Alert>

    <div
      v-if="store.state === 'loading'"
      class="flex flex-col gap-3"
      aria-busy="true"
      aria-label="Loading the queue"
    >
      <Skeleton v-for="index in 3" :key="index" class="h-32 w-full rounded-xl lg:h-16" />
    </div>

    <Empty v-else-if="store.state === 'error'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><DownloadIcon /></EmptyMedia>
        <EmptyTitle>The queue didn't load</EmptyTitle>
        <EmptyDescription>The server may be unreachable.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" @click="store.refresh()">
          <RotateCwIcon data-icon="inline-start" />
          Try again
        </Button>
      </EmptyContent>
    </Empty>

    <Empty v-else-if="store.state === 'empty'">
      <EmptyHeader>
        <EmptyMedia variant="icon"><DownloadIcon /></EmptyMedia>
        <EmptyTitle>Nothing is downloading</EmptyTitle>
        <EmptyDescription>Grabbed releases show here, and move as they download.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" as-child>
          <RouterLink to="/queue/history">
            <HistoryIcon data-icon="inline-start" />
            See what happened
          </RouterLink>
        </Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <div v-if="wide" class="rounded-xl bg-card px-2 ring-1 ring-foreground/10">
        <QueueTable :rows @action="choose" />
      </div>
      <QueueCards v-else :rows @action="choose" />
    </template>

    <RemoveDialog :target="confirming" :remove @close="confirming = undefined" @removed="removed" />
  </ScreenPage>
</template>
