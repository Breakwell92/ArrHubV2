<script setup lang="ts">
import type { LibraryTitleDetail } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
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
import { formatBytes } from './format';
import { useLibraryStore } from './library-store';

/**
 * Asks before removing a title from the library. Its files stay on disk unless the box is ticked.
 * Errors stay in the dialog; `removed` fires once the server has done it.
 */
const props = defineProps<{ title: LibraryTitleDetail }>();
const open = defineModel<boolean>('open', { required: true });
const emit = defineEmits<{ removed: [] }>();

const store = useLibraryStore();

const deleteFiles = shallowRef(false);
const sending = shallowRef(false);
const failure = shallowRef<string>();

// Each time it opens, it starts again with the files kept.
watch(open, (isOpen) => {
  if (!isOpen) return;
  deleteFiles.value = false;
  failure.value = undefined;
});

const filesSummary = computed(() => {
  const { files } = props.title;
  const bytes = files.reduce((total, file) => total + file.sizeBytes, 0);
  return `${String(files.length)} ${files.length === 1 ? 'file' : 'files'}, ${formatBytes(bytes)}`;
});
const hasFiles = computed(() => props.title.files.length > 0);

const messageOf = (error: unknown) => {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'It has already left the library.';
    return error.message;
  }
  return "The server didn't answer. Check the connection and try again.";
};

const confirm = async () => {
  if (sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    await store.remove(props.title, deleteFiles.value);
    open.value = false;
    emit('removed');
  } catch (error) {
    failure.value = messageOf(error);
  } finally {
    sending.value = false;
  }
};

const onOpenChange = (next: boolean) => {
  if (next || !sending.value) open.value = next;
};
</script>

<template>
  <AlertDialog :open @update:open="onOpenChange">
    <AlertDialogContent class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
      <AlertDialogHeader>
        <AlertDialogTitle class="break-words">Remove {{ title.title }}?</AlertDialogTitle>
        <AlertDialogDescription>
          It leaves the library, so ArrHub stops looking for it.
          <template v-if="!deleteFiles && hasFiles">Its files stay where they are.</template>
        </AlertDialogDescription>
      </AlertDialogHeader>

      <label
        v-if="hasFiles"
        class="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 has-checked:border-destructive/50 has-checked:bg-destructive/5"
      >
        <input
          v-model="deleteFiles"
          type="checkbox"
          class="mt-0.5 size-4 shrink-0 accent-destructive"
          :disabled="sending"
          data-testid="delete-files"
        />
        <span class="flex flex-col gap-0.5">
          <span class="text-sm font-medium">Also delete its files from disk</span>
          <span class="text-xs text-muted-foreground">{{ filesSummary }}</span>
        </span>
      </label>

      <p v-if="deleteFiles" class="text-sm font-medium text-destructive">
        The files are deleted for good. This can't be undone.
      </p>

      <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>

      <AlertDialogFooter>
        <AlertDialogCancel :disabled="sending">Cancel</AlertDialogCancel>
        <Button variant="destructive" :disabled="sending" @click="confirm">
          <Spinner v-if="sending" data-icon="inline-start" />
          {{
            sending ? 'Removing…' : deleteFiles ? 'Remove and delete files' : 'Remove from library'
          }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
