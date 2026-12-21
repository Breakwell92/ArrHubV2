<script setup lang="ts">
import { KeyRoundIcon } from '@lucide/vue';
import { shallowRef } from 'vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { problemMessage } from '../_shared/problem';
import { useBackupStore } from './backup-store';

/**
 * A passphrase that seals passwords and keys in scheduled backups. The server holds it in memory
 * until it restarts, and this field is emptied once it is sent, so it is never shown again.
 */
const store = useBackupStore();

const passphrase = shallowRef('');
const sending = shallowRef(false);
const status = shallowRef('');

const send = async (value: string | null) => {
  sending.value = true;
  status.value = '';
  try {
    await store.update({ passphrase: value });
    passphrase.value = '';
    status.value = value === null ? 'Forgotten.' : 'Held until ArrHub restarts.';
  } catch (reason) {
    status.value = problemMessage(reason);
  } finally {
    sending.value = false;
  }
};

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Passphrase</h2></CardTitle>
      <CardDescription>
        Passwords and keys in a backup are encrypted with it. Without one, they are left out, and
        everything else is still backed up.
      </CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-4">
      <p class="flex items-center gap-2 text-sm" data-testid="passphrase-state">
        <KeyRoundIcon
          class="size-4 shrink-0"
          :class="store.data?.hasSessionPassphrase ? 'text-brand' : 'text-muted-foreground'"
          aria-hidden="true"
        />
        {{
          store.data?.hasSessionPassphrase
            ? 'Scheduled backups encrypt passwords and keys until ArrHub restarts.'
            : 'Scheduled backups leave passwords and keys out.'
        }}
      </p>
      <form class="flex flex-col gap-3" @submit.prevent="send(passphrase)">
        <Field>
          <FieldLabel for="backup-passphrase">Passphrase for this session</FieldLabel>
          <div class="flex flex-wrap gap-2">
            <Input
              id="backup-passphrase"
              v-model="passphrase"
              type="password"
              autocomplete="new-password"
              spellcheck="false"
              :class="[inputClass, 'min-w-0 flex-1 basis-48']"
            />
            <Button type="submit" :class="inputClass" :disabled="sending || passphrase === ''">
              <Spinner v-if="sending" data-icon="inline-start" />
              Use it
            </Button>
          </div>
          <FieldDescription>
            It is never saved, so it is gone when ArrHub restarts. Keep it somewhere safe: a lost
            passphrase means those passwords and keys can't be restored.
          </FieldDescription>
        </Field>
      </form>
      <div class="flex flex-wrap items-center gap-3">
        <Button
          v-if="store.data?.hasSessionPassphrase"
          type="button"
          variant="outline"
          :class="inputClass"
          :disabled="sending"
          @click="send(null)"
        >
          Forget it
        </Button>
        <p role="status" class="text-sm text-muted-foreground" data-testid="passphrase-status">
          {{ status }}
        </p>
      </div>
    </CardContent>
  </Card>
</template>
