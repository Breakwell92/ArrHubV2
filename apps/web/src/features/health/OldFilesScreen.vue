<script setup lang="ts">
import type { LibraryFile } from '@arrhub/contracts';
import { HeartPulseIcon, Trash2Icon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { RouterLink } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { fileName, formatBytes } from '@/features/library/format';
import LoadState from '@/features/settings/_shared/LoadState.vue';
import { problemMessage } from '@/features/settings/_shared/problem';
import ScreenPage from '@/layouts/ScreenPage.vue';
import DeleteFilesDialog from './DeleteFilesDialog.vue';
import { countFiles, describeDeleted, reclaimableOf } from './format-files';
import { type DeletedFiles, useLibraryFilesStore } from './health-store';
import OldFileDetails from './OldFileDetails.vue';

/** Every file in the library by when it was created, the oldest first, to delete several at once. */
const store = useLibraryFilesStore();
store.keepFresh();

const picked = shallowRef<ReadonlySet<LibraryFile['id']>>(new Set());
const items = computed(() => store.data?.items ?? []);
// Only files still in the list, so nothing out of sight is deleted.
const selected = computed(() => items.value.filter(({ id }) => picked.value.has(id)));
const allSelected = computed(
  () => items.value.length > 0 && selected.value.length === items.value.length,
);

const toggle = (id: LibraryFile['id']) => {
  const next = new Set(picked.value);
  if (!next.delete(id)) next.add(id);
  picked.value = next;
};
const toggleAll = () => {
  picked.value = allSelected.value ? new Set() : new Set(items.value.map(({ id }) => id));
};

const confirming = shallowRef<LibraryFile[]>([]);
const announcement = shallowRef('');
const removed = (result: DeletedFiles) => {
  confirming.value = [];
  picked.value = new Set(result.failed.map(({ id }) => id));
  announcement.value = describeDeleted(result);
};
</script>

<template>
  <ScreenPage title="Oldest files">
    <template #actions>
      <Button variant="outline" as-child>
        <RouterLink to="/health">
          <HeartPulseIcon data-icon="inline-start" />
          Health
        </RouterLink>
      </Button>
    </template>
    <p
      role="status"
      :class="announcement ? 'rounded-lg bg-secondary px-3 py-2 text-sm' : 'sr-only'"
      data-testid="files-announcement"
    >
      {{ announcement }}
    </p>
    <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
      <p v-if="items.length === 0" class="text-sm text-muted-foreground">
        There are no files in the library.
      </p>
      <template v-else>
        <div
          class="sticky top-0 z-10 -mx-4 flex min-h-14 items-center justify-between gap-3 border-b bg-background px-4 py-1.5 md:mx-0 md:px-0"
        >
          <label class="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <input
              type="checkbox"
              class="size-4 shrink-0 accent-primary"
              :checked="allSelected"
              :indeterminate="selected.length > 0 && !allSelected"
              data-testid="select-all"
              @change="toggleAll"
            />
            <span data-testid="selection">
              {{
                selected.length > 0
                  ? `${String(selected.length)} selected · ${formatBytes(reclaimableOf(selected))}`
                  : `Select all ${String(items.length)} shown`
              }}
            </span>
          </label>
          <Button
            variant="destructive"
            class="h-11 shrink-0 md:h-9"
            :disabled="selected.length === 0"
            @click="confirming = selected"
          >
            <Trash2Icon data-icon="inline-start" />
            Delete
          </Button>
        </div>
        <ul class="flex flex-col divide-y">
          <li v-for="file in items" :key="file.id" :data-file="file.id">
            <label class="flex cursor-pointer items-start gap-3 py-3">
              <input
                type="checkbox"
                class="mt-1 size-4 shrink-0 accent-primary"
                :checked="picked.has(file.id)"
                :aria-label="`Select ${fileName(file.path)}`"
                @change="toggle(file.id)"
              />
              <OldFileDetails :file />
            </label>
          </li>
        </ul>
        <p v-if="store.moreError" role="alert" class="text-sm text-destructive">
          {{ problemMessage(store.moreError) }}
        </p>
        <div class="flex flex-wrap items-center gap-3">
          <Button
            v-if="store.hasMore"
            variant="outline"
            class="h-11 md:h-9"
            :disabled="store.loadingMore"
            @click="store.loadMore"
          >
            <Spinner v-if="store.loadingMore" data-icon="inline-start" />
            Show more
          </Button>
          <p class="text-sm text-muted-foreground" data-testid="files-shown">
            {{ items.length.toLocaleString() }} of {{ countFiles(store.data?.total ?? 0) }} shown
          </p>
        </div>
      </template>
    </LoadState>
    <DeleteFilesDialog
      :files="confirming"
      :remove="store.remove"
      @close="confirming = []"
      @removed="removed"
    />
  </ScreenPage>
</template>
