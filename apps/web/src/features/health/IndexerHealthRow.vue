<script setup lang="ts">
import type { CheckResult, IndexerHealthEntry } from '@arrhub/contracts';
import { RotateCwIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import CheckResultAlert from '@/features/settings/_shared/CheckResultAlert.vue';
import { problemMessage } from '@/features/settings/_shared/problem';
import { backoffEnds, formatUntil, indexerState, indexerStats, toneDot } from './format';

/** One indexer's health, with a test that ends a backoff when the indexer answers. */
const props = defineProps<{
  entry: IndexerHealthEntry;
  tryAgain: (indexerId: IndexerHealthEntry['indexerId']) => Promise<CheckResult>;
}>();

const state = computed(() => indexerState(props.entry));
const backoff = computed(() => {
  const until = backoffEnds(props.entry);
  if (!until) return undefined;
  const failures = props.entry.consecutiveFailures;
  return {
    text: `Searches skip it until ${formatUntil(until)}, after ${String(failures)} failures in a row.`,
    title: formatDateTime(until),
  };
});
const lastError = computed(() => {
  const { lastError: message, lastFailureAt, status } = props.entry;
  if (!message || status !== 'failing') return undefined;
  return {
    text: lastFailureAt
      ? `Last error, ${formatAgo(lastFailureAt)}: ${message}`
      : `Last error: ${message}`,
    title: lastFailureAt && formatDateTime(lastFailureAt),
  };
});
const stats = computed(() => indexerStats(props.entry));

const testing = shallowRef(false);
const result = shallowRef<CheckResult>();
const failure = shallowRef<string>();
const test = async () => {
  testing.value = true;
  result.value = undefined;
  failure.value = undefined;
  try {
    result.value = await props.tryAgain(props.entry.indexerId);
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    testing.value = false;
  }
};
</script>

<template>
  <li class="flex flex-col gap-2 py-3" :data-indexer="entry.name">
    <div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span class="font-medium">{{ entry.name }}</span>
          <span class="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="state">
            <span
              class="size-2 shrink-0 rounded-full"
              :class="toneDot[state.tone]"
              aria-hidden="true"
            />
            {{ state.label }}
          </span>
        </div>
        <p class="text-sm text-muted-foreground tabular-nums" data-testid="stats">{{ stats }}</p>
        <p
          v-if="backoff"
          class="text-sm text-destructive"
          :title="backoff.title"
          data-testid="backoff"
        >
          {{ backoff.text }}
        </p>
        <p
          v-if="lastError"
          class="text-sm break-words text-muted-foreground"
          :title="lastError.title"
          data-testid="last-error"
        >
          {{ lastError.text }}
        </p>
      </div>
      <Button
        v-if="entry.enabled"
        variant="outline"
        size="sm"
        class="h-11 md:h-8"
        :disabled="testing"
        :aria-label="`Try again: ${entry.name}`"
        @click="test"
      >
        <Spinner v-if="testing" data-icon="inline-start" />
        <RotateCwIcon v-else data-icon="inline-start" />
        Try again
      </Button>
    </div>
    <CheckResultAlert v-if="result" :result="result" />
    <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
  </li>
</template>
