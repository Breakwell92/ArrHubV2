<script setup lang="ts">
import { ApiError } from '@arrhub/contracts/client';
import { DownloadIcon } from '@lucide/vue';
import { computed, shallowRef, watch } from 'vue';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import ReleaseSize from './ReleaseSize.vue';
import { formatAge, type ReleaseRow } from './releases';

/**
 * Asks before grabbing. Open while `row` is set. Says when the release isn't V2's own pick, as the
 * server keeps that grab as feedback on how it ranks.
 */
const props = defineProps<{
  row: ReleaseRow | undefined;
  topName: string | undefined;
  grab: (row: ReleaseRow) => Promise<unknown>;
}>();
const emit = defineEmits<{ close: []; grabbed: [row: ReleaseRow] }>();

const sending = shallowRef(false);
const failure = shallowRef<string>();
// Kept while the dialog closes, so its text doesn't vanish during the animation.
const shown = shallowRef<ReleaseRow>();
watch(
  () => props.row,
  (row) => {
    if (row) shown.value = row;
    failure.value = undefined;
  },
  { immediate: true },
);

const isFeedback = computed(() => shown.value !== undefined && !shown.value.isTop);

const messageOf = (error: unknown) => {
  if (error instanceof ApiError) {
    if (error.status === 409) return `It can't be grabbed now: ${error.message}`;
    if (error.status === 502) return `The download client didn't take it: ${error.message}`;
    return error.message;
  }
  return "The server didn't answer. Check the connection and try again.";
};

const confirm = async () => {
  const row = props.row;
  if (!row || sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    await props.grab(row);
    emit('grabbed', row);
  } catch (error) {
    failure.value = messageOf(error);
  } finally {
    sending.value = false;
  }
};

const onOpenChange = (open: boolean) => {
  if (!open && !sending.value) emit('close');
};
</script>

<template>
  <AlertDialog :open="row !== undefined" @update:open="onOpenChange">
    <AlertDialogContent v-if="shown" class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
      <AlertDialogHeader>
        <AlertDialogTitle>Grab this release?</AlertDialogTitle>
        <AlertDialogDescription class="wrap-anywhere">{{ shown.name }}</AlertDialogDescription>
      </AlertDialogHeader>

      <dl class="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
        <div>
          <dt class="text-xs text-faint-foreground">Quality</dt>
          <dd>{{ shown.quality ?? '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-faint-foreground">Size</dt>
          <dd><ReleaseSize :row="shown" /></dd>
        </div>
        <div>
          <dt class="text-xs text-faint-foreground">Seeders</dt>
          <dd>{{ shown.seeders ?? '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-faint-foreground">Indexer</dt>
          <dd>{{ shown.indexerName }}</dd>
        </div>
        <div>
          <dt class="text-xs text-faint-foreground">Group</dt>
          <dd>{{ shown.group ?? '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-faint-foreground">Age</dt>
          <dd>{{ formatAge(shown.publishDate) }}</dd>
        </div>
      </dl>

      <p v-if="shown.rejection" class="text-sm text-warning">
        Rejected: {{ shown.rejection.reason }}. It will be sent anyway.
      </p>
      <p v-if="isFeedback" class="rounded-lg bg-secondary px-3 py-2 text-sm" data-testid="feedback">
        This isn't V2's pick<template v-if="topName"> ({{ topName }})</template>. Grabbing it is
        kept as feedback, so V2 learns what you prefer.
      </p>
      <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>

      <AlertDialogFooter>
        <AlertDialogCancel :disabled="sending">Cancel</AlertDialogCancel>
        <Button :disabled="sending" @click="confirm">
          <Spinner v-if="sending" data-icon="inline-start" />
          <DownloadIcon v-else data-icon="inline-start" />
          {{ sending ? 'Sending…' : 'Grab' }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
