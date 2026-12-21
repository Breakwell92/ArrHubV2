<script setup lang="ts">
import { RotateCcwIcon } from '@lucide/vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import LoadState from '../_shared/LoadState.vue';
import { useBackupStore } from './backup-store';
import BackupListCard from './BackupListCard.vue';
import PassphraseCard from './PassphraseCard.vue';
import ScheduleCard from './ScheduleCard.vue';

/** Backups of the database and settings: the schedule, the passphrase and the backups made. */
const store = useBackupStore();
store.keepFresh();
</script>

<template>
  <LoadState :state="store.state" :error="store.error" @retry="store.refresh">
    <div v-if="store.data" class="flex flex-col gap-4">
      <Alert v-if="store.data.restorePending" data-testid="restore-pending">
        <RotateCcwIcon aria-hidden="true" />
        <AlertTitle>A restore is waiting</AlertTitle>
        <AlertDescription>
          Restart ArrHub to finish it. Until then, it keeps using the database it has now.
        </AlertDescription>
      </Alert>
      <BackupListCard />
      <ScheduleCard />
      <PassphraseCard />
    </div>
  </LoadState>
</template>
