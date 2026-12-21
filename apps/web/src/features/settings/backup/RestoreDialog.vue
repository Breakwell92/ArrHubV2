<script setup lang="ts">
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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { formatDateTime } from '@/features/queue/format';
import { problemMessage } from '../_shared/problem';
import type { BackupInfo, RestoreResult } from './backup-store';

/**
 * Asks before restoring a backup, with its passphrase when its secrets are encrypted. Open while
 * `target` is set. The passphrase field starts empty every time and is emptied when it closes.
 */
const props = defineProps<{
  target: BackupInfo | undefined;
  restore: (name: string, passphrase?: string) => Promise<RestoreResult>;
}>();
const emit = defineEmits<{ close: []; restored: [result: RestoreResult] }>();

const passphrase = shallowRef('');
const sending = shallowRef(false);
const failure = shallowRef<string>();
// Kept while the dialog closes, so its text doesn't vanish during the animation.
const shown = shallowRef<BackupInfo>();
watch(
  () => props.target,
  (target) => {
    if (target) shown.value = target;
    passphrase.value = '';
    failure.value = undefined;
  },
  { immediate: true },
);

const confirm = async () => {
  const target = props.target;
  if (!target || sending.value) return;
  sending.value = true;
  failure.value = undefined;
  try {
    const secret =
      target.secrets === 'encrypted' && passphrase.value ? passphrase.value : undefined;
    const result = await props.restore(target.name, secret);
    passphrase.value = '';
    emit('restored', result);
  } catch (reason) {
    failure.value = problemMessage(reason);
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
        <AlertDialogTitle>Restore this backup?</AlertDialogTitle>
        <AlertDialogDescription>
          The library and settings go back to {{ formatDateTime(shown.createdAt) }}. It finishes
          when ArrHub restarts, and the database it replaces is kept beside it.
        </AlertDialogDescription>
      </AlertDialogHeader>

      <form id="restore-form" class="flex flex-col gap-3" @submit.prevent="confirm">
        <Field v-if="shown.secrets === 'encrypted'">
          <FieldLabel for="restore-passphrase">Passphrase</FieldLabel>
          <Input
            id="restore-passphrase"
            v-model="passphrase"
            type="password"
            autocomplete="off"
            spellcheck="false"
            class="h-11 md:h-9"
          />
          <FieldDescription>
            The one it was made with. Leave it empty to restore everything but the passwords and
            keys.
          </FieldDescription>
        </Field>
        <p v-else-if="shown.secrets === 'left_out'" class="text-sm text-muted-foreground">
          It was made without a passphrase, so passwords and keys have to be entered again.
        </p>
        <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
      </form>

      <AlertDialogFooter>
        <AlertDialogCancel :disabled="sending">Cancel</AlertDialogCancel>
        <Button type="submit" form="restore-form" :disabled="sending">
          <Spinner v-if="sending" data-icon="inline-start" />
          Restore
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
