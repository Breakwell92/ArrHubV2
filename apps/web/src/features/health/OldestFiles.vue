<script setup lang="ts">
import type { LibraryFile } from '@arrhub/contracts';
import { ChevronRightIcon, Trash2Icon } from '@lucide/vue';
import { shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import { fileName } from '@/features/library/format';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import DeleteFilesDialog from './DeleteFilesDialog.vue';
import { countFiles, describeDeleted } from './format-files';
import { type DeletedFiles, useHealthSummaryStore, useOldestFilesStore } from './health-store';
import OldFileDetails from './OldFileDetails.vue';

/** The oldest files in the library, each deleted only after a confirm, and a way to see them all. */
const store = useOldestFilesStore();
store.keepFresh();
const summary = useHealthSummaryStore();

const confirming = shallowRef<LibraryFile[]>([]);
const announcement = shallowRef('');
const removed = (result: DeletedFiles) => {
  confirming.value = [];
  announcement.value = describeDeleted(result);
  void summary.refresh();
};
</script>

<template>
  <section class="flex flex-col gap-3 border-t pt-4" aria-labelledby="oldest-files">
    <div class="flex flex-col gap-1">
      <h3 id="oldest-files" class="font-medium">Oldest files</h3>
      <p class="text-sm text-muted-foreground">What has been in your library the longest.</p>
    </div>
    <p
      role="status"
      :class="announcement ? 'rounded-lg bg-secondary px-3 py-2 text-sm' : 'sr-only'"
      data-testid="files-announcement"
    >
      {{ announcement }}
    </p>
    <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
      <template v-if="store.data">
        <p v-if="store.data.items.length === 0" class="text-sm text-muted-foreground">
          There are no files in the library.
        </p>
        <template v-else>
          <ul class="flex flex-col divide-y">
            <li
              v-for="file in store.data.items"
              :key="file.id"
              class="flex items-start justify-between gap-3 py-3"
              :data-file="file.id"
            >
              <OldFileDetails :file />
              <Button
                variant="outline"
                size="sm"
                class="h-11 shrink-0 text-destructive md:h-8"
                :aria-label="`Delete: ${fileName(file.path)}`"
                @click="confirming = [file]"
              >
                <Trash2Icon data-icon="inline-start" />
                Delete
              </Button>
            </li>
          </ul>
          <Button variant="outline" class="h-11 self-start md:h-9" as-child>
            <RouterLink to="/health/files">
              See all {{ countFiles(store.data.total) }}
              <ChevronRightIcon data-icon="inline-end" />
            </RouterLink>
          </Button>
        </template>
      </template>
    </LoadState>
    <DeleteFilesDialog
      :files="confirming"
      :remove="store.remove"
      @close="confirming = []"
      @removed="removed"
    />
  </section>
</template>
