<script setup lang="ts">
import { computed } from 'vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import LoadState from '../_shared/LoadState.vue';
import { reputationRows, type ReputationRow } from './reputation';
import { useReputationStore } from './reputation-store';

/** Release groups and indexers, and how often their language claims held. */
const store = useReputationStore();
store.keepFresh();

const groups = computed(() => {
  const data = store.data;
  if (!data) return [];
  const rows = reputationRows(data.entries, data.indexerNames);
  return [
    { kind: 'release_group', heading: 'Release groups' },
    { kind: 'indexer', heading: 'Indexers' },
  ]
    .map((group) => ({ ...group, rows: rows.filter((row) => row.kind === group.kind) }))
    .filter((group) => group.rows.length > 0);
});

const toneText: Record<ReputationRow['tone'], string> = {
  good: 'text-brand',
  mixed: 'text-warning',
  bad: 'text-destructive',
};
const percent = (share: number | undefined) =>
  share === undefined ? '–' : `${String(Math.round(share * 100))}%`;
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Reputation</h2></CardTitle>
      <CardDescription>
        How often a release group or indexer had the audio it claimed. ArrHub learns this from
        checked downloads, and trusts claims that held.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
        <div class="flex flex-col gap-5">
          <section
            v-for="group in groups"
            :key="group.kind"
            :aria-labelledby="`reputation-${group.kind}`"
          >
            <h3
              :id="`reputation-${group.kind}`"
              class="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase"
            >
              {{ group.heading }}
            </h3>
            <ul class="divide-y">
              <li
                v-for="row in group.rows"
                :key="row.id"
                :data-reputation="row.name"
                class="flex min-h-12 items-center gap-3 py-2"
              >
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="truncate font-medium">{{ row.name }}</span>
                  <span class="text-xs text-muted-foreground">
                    {{ row.claim }}: held {{ row.held }} of {{ row.total }}
                  </span>
                </div>
                <span class="text-sm font-semibold tabular-nums" :class="toneText[row.tone]">
                  {{ percent(row.share) }}
                </span>
              </li>
            </ul>
          </section>
        </div>
      </LoadState>
      <p v-if="store.state === 'empty'" class="text-sm text-muted-foreground">
        Nothing yet. It fills in as downloads are checked.
      </p>
    </CardContent>
  </Card>
</template>
