<script setup lang="ts">
import type { SearchTarget } from '@arrhub/contracts';
import { CircleCheckIcon, RotateCwIcon, SearchXIcon } from '@lucide/vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import GrabDialog from './GrabDialog.vue';
import IndexerStatus from './IndexerStatus.vue';
import RejectedSection from './RejectedSection.vue';
import ReleaseCards from './ReleaseCards.vue';
import ReleaseTable from './ReleaseTable.vue';
import { rejectedGroups, type ReleaseRow, shortlistRows } from './releases';
import { useInteractiveSearch } from './useInteractiveSearch';

/** One interactive search: the shortlist first, then what was rejected and why. */
const props = defineProps<{ target: SearchTarget }>();

const search = useInteractiveSearch(props.target);
search.keepFresh();

const wide = useMediaQuery('(min-width: 1024px)');
const data = computed(() => search.data.value);
const running = computed(() => data.value?.status === 'running');
const shortlist = computed(() => (data.value ? shortlistRows(data.value) : []));
const rejected = computed(() => (data.value ? rejectedGroups(data.value) : []));
const topName = computed(() => shortlist.value.find((row) => row.isTop)?.name);

const grabbed = shallowRef<ReadonlySet<string>>(new Set());
const confirming = shallowRef<ReleaseRow>();
const lastGrab = shallowRef<string>();

const onGrabbed = (row: ReleaseRow) => {
  grabbed.value = new Set([...grabbed.value, row.id]);
  lastGrab.value = row.name;
  confirming.value = undefined;
};

const again = () => {
  grabbed.value = new Set();
  lastGrab.value = undefined;
  search.again();
};
</script>

<template>
  <div class="flex flex-col gap-5">
    <div v-if="search.state.value === 'loading'" class="flex flex-col gap-3" aria-busy="true">
      <p class="text-sm text-muted-foreground" role="status">Asking the indexers…</p>
      <Skeleton v-for="n in 3" :key="n" class="h-28 w-full rounded-xl lg:h-12" />
    </div>

    <div
      v-else-if="search.state.value === 'error'"
      class="flex flex-col items-start gap-3 text-sm"
      role="alert"
    >
      <p class="text-destructive">The search didn't start. Is the server running?</p>
      <Button variant="outline" @click="again"
        ><RotateCwIcon data-icon="inline-start" />Try again</Button
      >
    </div>

    <template v-else-if="data">
      <div class="flex flex-col-reverse gap-3 sm:flex-row sm:items-start">
        <IndexerStatus class="min-w-0 flex-1" :indexers="data.indexers" :running />
        <Button variant="outline" class="self-end sm:self-start" :disabled="running" @click="again">
          <RotateCwIcon data-icon="inline-start" />Search again
        </Button>
      </div>

      <Alert v-if="lastGrab" class="border-brand/40">
        <CircleCheckIcon class="text-brand" />
        <AlertTitle>Sent to the download client</AlertTitle>
        <AlertDescription>
          <span class="break-all">{{ lastGrab }}</span>
          <RouterLink to="/queue" class="font-medium text-brand underline-offset-4 hover:underline">
            Open the queue
          </RouterLink>
        </AlertDescription>
      </Alert>

      <section class="flex flex-col gap-2" aria-labelledby="shortlist-heading">
        <h2
          id="shortlist-heading"
          class="text-xs font-bold tracking-wider text-faint-foreground uppercase"
        >
          Shortlist
        </h2>
        <template v-if="shortlist.length > 0">
          <div v-if="wide" class="rounded-xl bg-card px-2 ring-1 ring-foreground/10">
            <ReleaseTable :rows="shortlist" :grabbed scored @grab="(row) => (confirming = row)" />
          </div>
          <ReleaseCards v-else :rows="shortlist" :grabbed @grab="(row) => (confirming = row)" />
        </template>
        <p v-else-if="running" class="text-sm text-muted-foreground">
          Nothing yet. Releases appear here as each indexer answers.
        </p>
        <Empty v-else class="rounded-xl bg-card ring-1 ring-foreground/10">
          <EmptyHeader>
            <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
            <EmptyTitle>Nothing made the shortlist</EmptyTitle>
            <EmptyDescription>
              {{
                rejected.length > 0
                  ? 'Every release found was rejected. See why below.'
                  : 'The indexers found no releases.'
              }}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </section>

      <RejectedSection
        v-if="rejected.length > 0"
        :groups="rejected"
        :grabbed
        @grab="(row) => (confirming = row)"
      />

      <p v-if="search.error.value" class="text-sm text-muted-foreground" role="status">
        Couldn't get the latest results. Showing what came before.
      </p>
    </template>

    <GrabDialog
      :row="confirming"
      :top-name
      :grab="(row) => search.grab(row.id)"
      @close="confirming = undefined"
      @grabbed="onGrabbed"
    />
  </div>
</template>
