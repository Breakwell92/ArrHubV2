<script setup lang="ts">
import { computed } from 'vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import { backoffEnds } from './format';
import { useIndexerHealthStore } from './health-store';
import IndexerHealthRow from './IndexerHealthRow.vue';

/** Every indexer's health, enabled ones first. */
const store = useIndexerHealthStore();
store.keepFresh();

const entries = computed(() =>
  [...(store.data?.items ?? [])].sort(
    (left, right) => Number(right.enabled) - Number(left.enabled),
  ),
);

const description = computed(() => {
  // Counted from the list rather than the summary, so a backoff that has ended isn't counted.
  const enabled = entries.value.filter((entry) => entry.enabled);
  if (enabled.length === 0) return 'How searches and tests have gone since ArrHub started.';
  const count = (keep: (entry: (typeof enabled)[number]) => boolean) => enabled.filter(keep).length;
  const healthy = count((entry) => entry.status === 'healthy');
  const failing = count((entry) => entry.status === 'failing');
  const backedOff = count((entry) => backoffEnds(entry) !== undefined);
  const parts = [`${String(healthy)} of ${String(enabled.length)} healthy`];
  if (failing > 0) parts.push(`${String(failing)} failing`);
  if (backedOff > 0) parts.push(`${String(backedOff)} backed off`);
  return `${parts.join(', ')}, since ArrHub started.`;
});
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Indexers</h2></CardTitle>
      <CardDescription data-testid="indexer-summary">{{ description }}</CardDescription>
    </CardHeader>
    <CardContent>
      <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
        <p v-if="entries.length === 0" class="text-sm text-muted-foreground">
          No indexers yet. Add one in Settings.
        </p>
        <ul v-else class="flex flex-col divide-y">
          <IndexerHealthRow
            v-for="entry in entries"
            :key="entry.indexerId"
            :entry="entry"
            :try-again="store.tryAgain"
          />
        </ul>
      </LoadState>
    </CardContent>
  </Card>
</template>
