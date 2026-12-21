<script setup lang="ts">
import { ArchiveRestoreIcon, DatabaseBackupIcon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { formatBytes } from '@/features/library/format';
import { formatAgo, formatDateTime } from '@/features/queue/format';
import { problemMessage } from '../_shared/problem';
import { type BackupInfo, type RestoreResult, useBackupStore } from './backup-store';
import RestoreDialog from './RestoreDialog.vue';

/** The backups in the folder, newest first, with a way to make one now or restore one. */
const store = useBackupStore();

const secretsText: Record<BackupInfo['secrets'], string> = {
  encrypted: 'Passwords encrypted',
  left_out: 'No passwords',
  none: 'No passwords to keep',
};

const backingUp = shallowRef(false);
const status = shallowRef('');
const backUpNow = async () => {
  backingUp.value = true;
  status.value = '';
  try {
    const made = await store.backUpNow();
    status.value =
      made.secrets === 'left_out'
        ? 'Backed up, without passwords and keys, as no passphrase is set.'
        : 'Backed up.';
  } catch (reason) {
    status.value = problemMessage(reason);
  } finally {
    backingUp.value = false;
  }
};

const restoring = shallowRef<BackupInfo>();
const restored = shallowRef<RestoreResult>();
const onRestored = (result: RestoreResult) => {
  restoring.value = undefined;
  restored.value = result;
};

const lastRun = computed(() => store.data?.lastRun);
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Backup and restore</h2></CardTitle>
      <CardDescription>
        In {{ store.data?.settings.folder }}.
        <template v-if="lastRun">
          The last one
          <span v-if="lastRun.ok">
            was made
            <time :datetime="lastRun.at" :title="formatDateTime(lastRun.at)">
              {{ formatAgo(lastRun.at) }}</time>.
          </span>
          <span v-else class="text-destructive" data-testid="last-run-failed">
            failed: {{ lastRun.message }}
          </span>
        </template>
      </CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-4">
      <Alert v-if="restored" data-testid="restore-result" class="border-brand/40">
        <ArchiveRestoreIcon aria-hidden="true" />
        <AlertTitle>{{ restored.message }}</AlertTitle>
        <AlertDescription v-if="restored.leftOut.length > 0" class="flex flex-col gap-1">
          Left out:
          <ul class="list-disc pl-5">
            <li v-for="label in restored.leftOut" :key="label">{{ label }}</li>
          </ul>
        </AlertDescription>
      </Alert>

      <div class="flex flex-wrap items-center gap-3">
        <Button class="h-11 md:h-9" :disabled="backingUp" @click="backUpNow">
          <Spinner v-if="backingUp" data-icon="inline-start" />
          <DatabaseBackupIcon v-else data-icon="inline-start" />
          Back up now
        </Button>
        <p role="status" class="text-sm text-muted-foreground" data-testid="backup-status">
          {{ status }}
        </p>
      </div>

      <p v-if="store.data?.backups.length === 0" class="text-sm text-muted-foreground">
        No backups yet.
      </p>
      <ul class="flex flex-col divide-y" aria-label="Backups">
        <li
          v-for="backup in store.data?.backups"
          :key="backup.name"
          class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
          data-backup
        >
          <div class="flex min-w-0 flex-col gap-1">
            <time :datetime="backup.createdAt" class="font-medium">
              {{ formatDateTime(backup.createdAt) }}
            </time>
            <div class="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
              <Badge variant="secondary">
                {{ backup.trigger === 'scheduled' ? 'Scheduled' : 'By hand' }}
              </Badge>
              <Badge :variant="backup.secrets === 'left_out' ? 'outline' : 'secondary'">
                {{ secretsText[backup.secrets] }}
              </Badge>
              <span class="tabular-nums">{{ formatBytes(backup.sizeBytes) }}</span>
              <span>ArrHub {{ backup.serverVersion }}</span>
            </div>
            <p v-if="backup.problem" class="text-sm text-destructive">{{ backup.problem }}</p>
          </div>
          <Button
            variant="outline"
            class="h-11 md:h-9"
            :disabled="backup.problem !== undefined"
            :aria-label="`Restore the backup from ${formatDateTime(backup.createdAt)}`"
            @click="restoring = backup"
          >
            Restore
          </Button>
        </li>
      </ul>
    </CardContent>

    <RestoreDialog
      :target="restoring"
      :restore="store.restore"
      @close="restoring = undefined"
      @restored="onRestored"
    />
  </Card>
</template>
