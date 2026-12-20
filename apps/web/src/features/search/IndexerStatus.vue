<script setup lang="ts">
import type { IndexerSearch } from '@arrhub/contracts';
import { TriangleAlertIcon } from '@lucide/vue';
import { computed } from 'vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';

/** How far the search has got, and a small banner for each indexer that failed. */
const props = defineProps<{ indexers: IndexerSearch[]; running: boolean }>();

const failed = computed(() => props.indexers.filter(({ status }) => status === 'failed'));
const answered = computed(() => props.indexers.filter(({ status }) => status !== 'searching'));
</script>

<template>
  <div class="flex flex-col gap-2">
    <p
      v-if="running"
      class="flex items-center gap-2 text-sm text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      <Spinner />
      Searching: {{ answered.length }} of {{ indexers.length }} indexers have answered
    </p>
    <Alert v-if="failed.length > 0" class="border-warning/40 py-2 text-warning">
      <TriangleAlertIcon />
      <AlertTitle>
        {{ failed.length === 1 ? 'An indexer failed' : `${String(failed.length)} indexers failed` }}
      </AlertTitle>
      <AlertDescription class="text-foreground">
        <ul>
          <li v-for="indexer in failed" :key="indexer.indexerId">
            <span class="font-medium">{{ indexer.name }}</span><template v-if="indexer.error"
              >: {{ indexer.error }}</template
            >
          </li>
        </ul>
      </AlertDescription>
    </Alert>
  </div>
</template>
