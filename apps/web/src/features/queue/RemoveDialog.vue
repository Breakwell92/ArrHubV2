<script setup lang="ts">
import type { QueueItem } from '@arrhub/contracts';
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
import { type QueueAction, queueActions } from './status';

/**
 * Asks before removing a download, saying what goes with it. Open while `target` is set. Every
 * choice deletes what was downloaded, so every choice asks.
 */
const props = defineProps<{
  target: { item: QueueItem; action: QueueAction } | undefined;
  remove: (item: QueueItem, action: QueueAction) => Promise<unknown>;
}>();
const emit = defineEmits<{ close: []; removed: [item: QueueItem, action: QueueAction] }>();

const sending = shallowRef(false);
const failure = shallowRef<string>();
// Kept while the dialog closes, so its text doesn't vanish during the animation.
const shown = shallowRef<{ item: QueueItem; action: QueueAction }>();
watch(
  () => props.target,
  (target) => {
    if (target) shown.value = target;
    failure.value = undefined;
  },
  { immediate: true },
);

const messageOf = (error: unknown) => {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'It has already left the queue.';
    if (error.status === 502) return `The download client didn't answer: ${error.message}`;
    return error.message;
  }
  return "The server didn't answer. Check the connection and try again.";
};

const confirm = async () => {
  const target = props.target;
  if (!target || sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    await props.remove(target.item, target.action);
    emit('removed', target.item, target.action);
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
        <AlertDialogTitle>{{ queueActions[shown.action].title }}</AlertDialogTitle>
        <AlertDialogDescription class="wrap-anywhere">
          {{ shown.item.titleName }}: {{ shown.item.torrentName }}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <ul class="flex list-disc flex-col gap-1.5 pl-5 text-sm">
        <li>
          It leaves the download client, and what it downloaded is deleted.
          <template v-if="shown.item.importResult?.status === 'imported'">
            The files already in the library stay.
          </template>
        </li>
        <li v-if="queueActions[shown.action].blocklist">
          This release is blocklisted, so it is never grabbed again.
        </li>
        <li v-else>It can be grabbed again later.</li>
        <li v-if="queueActions[shown.action].searchAgain">
          ArrHub then searches for another release.
        </li>
      </ul>

      <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>

      <AlertDialogFooter>
        <AlertDialogCancel :disabled="sending">Cancel</AlertDialogCancel>
        <Button
          :variant="shown.action === 'searchAgain' ? 'default' : 'destructive'"
          :disabled="sending"
          @click="confirm"
        >
          <Spinner v-if="sending" data-icon="inline-start" />
          {{ sending ? 'Removing…' : queueActions[shown.action].confirm }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
