<script setup lang="ts">
import type { CleanupSuggestion } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { FileXIcon, Trash2Icon, UploadIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatBytes } from '@/features/library/format';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import CleanupDialog from './CleanupDialog.vue';
import OldestFiles from './OldestFiles.vue';
import { useCleanupStore, useHealthSummaryStore } from './health-store';

/** What could go to free space, each removed only after a confirm. */
const store = useCleanupStore();
store.keepFresh();
const summary = useHealthSummaryStore();

const kindDetails = {
  seeded_torrent: { label: 'Seeded torrent', icon: UploadIcon, action: 'Remove' },
  superseded_file: { label: 'Replaced file', icon: FileXIcon, action: 'Delete' },
} as const;

const rows = computed(() =>
  (store.data?.items ?? []).map((suggestion) => ({
    suggestion,
    ...kindDetails[suggestion.kind],
    name: suggestion.kind === 'seeded_torrent' ? suggestion.torrentName : suggestion.path,
    detail:
      suggestion.kind === 'superseded_file'
        ? {
            text: `Replaced ${formatAgo(suggestion.replacedAt)}`,
            title: formatDateTime(suggestion.replacedAt),
          }
        : undefined,
  })),
);

const description = computed(() => {
  const list = store.data;
  if (!list || list.items.length === 0) return 'Nothing is removed until you confirm it.';
  return `${formatBytes(list.reclaimableBytes)} could be freed. Nothing is removed until you confirm it.`;
});

const confirming = shallowRef<CleanupSuggestion>();
const announcement = shallowRef('');

const remove = async (suggestion: CleanupSuggestion) => {
  try {
    if (suggestion.kind === 'seeded_torrent') await store.removeTorrent(suggestion);
    else await store.removeFile(suggestion);
  } catch (error) {
    // Already gone, so the list is out of date.
    if (error instanceof ApiError && error.status === 404) void store.refresh();
    throw error;
  }
};
const removed = (suggestion: CleanupSuggestion) => {
  confirming.value = undefined;
  const what = suggestion.kind === 'seeded_torrent' ? 'Removed the torrent' : 'Deleted the file';
  announcement.value = `${what}, freeing about ${formatBytes(suggestion.reclaimableBytes)}.`;
  void summary.refresh();
};
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Cleanup</h2></CardTitle>
      <CardDescription data-testid="cleanup-summary">{{ description }}</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-3">
      <p class="sr-only" aria-live="polite">{{ announcement }}</p>
      <p
        v-if="announcement"
        aria-hidden="true"
        class="rounded-lg bg-secondary px-3 py-2 text-sm"
        data-testid="announcement"
      >
        {{ announcement }}
      </p>
      <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
        <div v-if="store.data" class="flex flex-col gap-3">
          <Alert
            v-for="warning in store.data.warnings"
            :key="warning"
            data-testid="cleanup-warning"
          >
            <AlertTitle>Not everything was checked</AlertTitle>
            <AlertDescription>{{ warning }}</AlertDescription>
          </Alert>
          <p v-if="rows.length === 0" class="text-sm text-muted-foreground">Nothing to clean up.</p>
          <ul v-else class="flex flex-col divide-y">
            <li
              v-for="row in rows"
              :key="row.suggestion.id"
              class="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3"
              :data-suggestion="row.suggestion.kind"
            >
              <div class="flex min-w-0 flex-1 gap-3">
                <component
                  :is="row.icon"
                  class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div class="flex min-w-0 flex-col gap-0.5">
                  <p class="flex flex-wrap items-baseline gap-x-2">
                    <span class="font-medium">{{ row.suggestion.titleName ?? row.label }}</span>
                    <span class="text-sm text-muted-foreground tabular-nums">
                      {{ row.label }} · {{ formatBytes(row.suggestion.reclaimableBytes) }}
                    </span>
                  </p>
                  <p class="font-mono text-xs wrap-anywhere text-muted-foreground">
                    {{ row.name }}
                  </p>
                  <p class="text-sm">{{ row.suggestion.reason }}</p>
                  <p
                    v-if="row.detail"
                    class="text-xs text-muted-foreground"
                    :title="row.detail.title"
                  >
                    {{ row.detail.text }}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                class="h-11 text-destructive md:h-8"
                :aria-label="`${row.action}: ${row.name}`"
                @click="confirming = row.suggestion"
              >
                <Trash2Icon data-icon="inline-start" />
                {{ row.action }}
              </Button>
            </li>
          </ul>
        </div>
      </LoadState>
      <OldestFiles />
    </CardContent>
  </Card>

  <CleanupDialog
    :target="confirming"
    :remove="remove"
    @close="confirming = undefined"
    @removed="removed"
  />
</template>
