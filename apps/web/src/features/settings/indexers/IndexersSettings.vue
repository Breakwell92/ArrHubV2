<script setup lang="ts">
import type { IndexerEntry } from '@arrhub/contracts';
import { PlusIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { useServerEvent } from '@/api/live-events';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useGeneralSettingsStore } from '../_shared/general-settings-store';
import LoadState from '../_shared/LoadState.vue';
import FlareSolverrCard from './FlareSolverrCard.vue';
import IndexerForm from './IndexerForm.vue';
import IndexerItem from './IndexerItem.vue';
import { useIndexersStore } from './indexers-store';

const store = useIndexersStore();
store.keepFresh();
useServerEvent('indexer_health', ({ health }) => {
  store.setHealth(health);
});
const settings = useGeneralSettingsStore();

const indexers = computed(() => store.data?.indexers ?? []);
const nextPriority = computed(
  () => Math.max(0, ...indexers.value.map(({ priority }) => priority)) + 1,
);

/** The indexer being changed, 'new' for one being added, or nothing. */
const editing = shallowRef<IndexerEntry['id'] | 'new'>();
const status = shallowRef('');

const onSaved = (indexer: IndexerEntry) => {
  status.value = editing.value === 'new' ? `Added ${indexer.name}.` : `Saved ${indexer.name}.`;
  store.keep(indexer);
  editing.value = undefined;
};
const onRemoved = (indexer: IndexerEntry) => {
  status.value = `Deleted ${indexer.name}.`;
  store.drop(indexer.id);
};
</script>

<template>
  <div class="flex flex-col gap-4">
    <Card>
      <CardHeader>
        <CardTitle><h2>Indexers</h2></CardTitle>
        <CardDescription>
          Where ArrHub looks for releases. Bundled indexers need no address of their own.
        </CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-3">
        <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
          <p v-if="indexers.length === 0" class="text-sm text-muted-foreground">
            No indexers yet, so nothing can be found.
          </p>
          <ul class="flex flex-col divide-y" aria-label="Indexers">
            <template v-for="indexer in indexers" :key="indexer.id">
              <li v-if="editing === indexer.id" class="py-3">
                <h3 class="mb-3 font-medium">Change {{ indexer.name }}</h3>
                <IndexerForm
                  :indexer
                  :definitions="store.data?.definitions ?? []"
                  :next-priority
                  :flare-solverr-set="!!settings.data?.flareSolverrUrl"
                  @saved="onSaved"
                  @cancel="editing = undefined"
                />
              </li>
              <IndexerItem
                v-else
                :indexer
                @changed="store.keep"
                @edit="editing = indexer.id"
                @removed="onRemoved(indexer)"
              />
            </template>
          </ul>
          <p role="status" class="text-sm text-muted-foreground empty:hidden">{{ status }}</p>
          <div v-if="editing === 'new'" class="rounded-lg border p-4">
            <h3 class="mb-3 font-medium">Add an indexer</h3>
            <IndexerForm
              :definitions="store.data?.definitions ?? []"
              :next-priority
              :flare-solverr-set="!!settings.data?.flareSolverrUrl"
              @saved="onSaved"
              @cancel="editing = undefined"
            />
          </div>
          <Button
            v-else
            variant="outline"
            class="h-11 w-fit md:h-9"
            @click="
              editing = 'new';
              status = '';
            "
          >
            <PlusIcon data-icon="inline-start" />
            Add indexer
          </Button>
        </LoadState>
      </CardContent>
    </Card>
    <FlareSolverrCard />
  </div>
</template>
