<script setup lang="ts">
import type { CleanupSuggestion } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { shallowRef, watch } from 'vue';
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
import { formatBytes } from '@/features/library/format';
import { problemMessage } from '@/features/settings/_shared/problem';

/**
 * Asks before a cleanup suggestion removes anything. Open while `target` is set. A replaced file
 * is deleted for good, as there is no recycle folder, so the dialog says so.
 */
const props = defineProps<{
  target: CleanupSuggestion | undefined;
  remove: (suggestion: CleanupSuggestion) => Promise<unknown>;
}>();
const emit = defineEmits<{ close: []; removed: [suggestion: CleanupSuggestion] }>();

const sending = shallowRef(false);
const failure = shallowRef<string>();
// Kept while the dialog closes, so its text doesn't vanish during the animation.
const shown = shallowRef<CleanupSuggestion>();
watch(
  () => props.target,
  (target) => {
    if (target) shown.value = target;
    failure.value = undefined;
  },
  { immediate: true },
);

const messageOf = (error: unknown) => {
  if (error instanceof ApiError && error.status === 404) {
    return 'It has already gone. The list loads again to show what is left.';
  }
  if (error instanceof ApiError && error.status === 502) {
    return `The download client didn't answer: ${error.message}`;
  }
  return problemMessage(error);
};

const confirm = async () => {
  const target = props.target;
  if (!target || sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    await props.remove(target);
    emit('removed', target);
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
  <AlertDialog :open="target !== undefined" @update:open="onOpenChange">
    <AlertDialogContent v-if="shown" class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
      <AlertDialogHeader>
        <AlertDialogTitle>
          {{
            shown.kind === 'seeded_torrent' ? 'Remove this torrent?' : 'Delete this file for good?'
          }}
        </AlertDialogTitle>
        <AlertDialogDescription class="wrap-anywhere">
          {{ shown.kind === 'seeded_torrent' ? shown.torrentName : shown.path }}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <ul class="flex list-disc flex-col gap-1.5 pl-5 text-sm">
        <template v-if="shown.kind === 'seeded_torrent'">
          <li>
            It leaves the download client and stops seeding, and what it downloaded is deleted.
          </li>
          <li>The files already in the library stay.</li>
        </template>
        <template v-else>
          <li class="font-medium text-destructive">
            The delete is permanent. There is no recycle folder, so it can't be undone.
          </li>
          <li>The file that replaced it stays in the library.</li>
        </template>
        <li>It frees about {{ formatBytes(shown.reclaimableBytes) }}.</li>
      </ul>

      <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>

      <AlertDialogFooter>
        <AlertDialogCancel :disabled="sending">Cancel</AlertDialogCancel>
        <Button variant="destructive" :disabled="sending" @click="confirm">
          <Spinner v-if="sending" data-icon="inline-start" />
          <template v-if="sending">Removing…</template>
          <template v-else>
            {{ shown.kind === 'seeded_torrent' ? 'Remove torrent' : 'Delete for good' }}
          </template>
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
