<script setup lang="ts">
import type { LibraryFile } from '@arrhub/contracts';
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
import { fileName, formatBytes } from '@/features/library/format';
import { problemMessage } from '@/features/settings/_shared/problem';
import { countFiles, reclaimableOf } from './format-files';
import type { DeletedFiles } from './health-store';

/** Asks before library files are deleted for good. Open while `files` holds any. */
const props = defineProps<{
  files: readonly LibraryFile[];
  remove: (files: readonly LibraryFile[]) => Promise<DeletedFiles>;
}>();
const emit = defineEmits<{ close: []; removed: [result: DeletedFiles] }>();

const sending = shallowRef(false);
const failure = shallowRef<string>();
// Kept while the dialog closes, so its text doesn't vanish during the animation.
const shown = shallowRef<readonly LibraryFile[]>([]);
watch(
  () => props.files,
  (files) => {
    if (files.length > 0) shown.value = files;
    failure.value = undefined;
  },
  { immediate: true },
);
const only = computed(() => (shown.value.length === 1 ? shown.value[0] : undefined));

const confirm = async () => {
  if (props.files.length === 0 || sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    emit('removed', await props.remove(props.files));
  } catch (error) {
    failure.value = problemMessage(error);
  } finally {
    sending.value = false;
  }
};

const onOpenChange = (open: boolean) => {
  if (!open && !sending.value) emit('close');
};
</script>

<template>
  <AlertDialog :open="files.length > 0" @update:open="onOpenChange">
    <AlertDialogContent class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
      <AlertDialogHeader>
        <AlertDialogTitle>
          {{ only ? 'Delete this file for good?' : `Delete ${countFiles(shown.length)} for good?` }}
        </AlertDialogTitle>
        <AlertDialogDescription class="wrap-anywhere">
          {{ only ? fileName(only.path) : 'Every file you selected is deleted from the disk.' }}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <ul class="flex list-disc flex-col gap-1.5 pl-5 text-sm">
        <li class="font-medium text-destructive">
          The delete is permanent. There is no recycle folder, so it can't be undone.
        </li>
        <li>
          {{ only ? 'Its title stays' : 'Their titles stay' }} in the library, but ArrHub stops
          looking for what you delete, so it isn't downloaded again.
        </li>
        <li>It frees about {{ formatBytes(reclaimableOf(shown)) }}.</li>
      </ul>

      <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>

      <AlertDialogFooter>
        <AlertDialogCancel :disabled="sending">Cancel</AlertDialogCancel>
        <Button variant="destructive" :disabled="sending" @click="confirm">
          <Spinner v-if="sending" data-icon="inline-start" />
          {{ sending ? 'Deleting…' : 'Delete for good' }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
