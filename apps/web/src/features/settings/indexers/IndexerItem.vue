<script setup lang="ts">
import type { CheckResult, IndexerEntry } from '@arrhub/contracts';
import { PencilIcon, PlugZapIcon, Trash2Icon } from '@lucide/vue';
import { computed, shallowRef } from 'vue';
import { api } from '@/api';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import ToggleSwitch from '../_shared/SettingsSwitch.vue';
import { formatAgo } from '@/features/queue/format';
import CheckResultAlert from '../_shared/CheckResultAlert.vue';
import { problemMessage } from '../_shared/problem';

/** One indexer: its health, a switch to turn it on or off, and a test. */
const props = defineProps<{ indexer: IndexerEntry }>();
const emit = defineEmits<{ changed: [indexer: IndexerEntry]; edit: []; removed: [] }>();

const health = computed(() => {
  const { status, lastError, lastSuccessAt, responseMs } = props.indexer.health;
  if (status === 'failing')
    return { tone: 'text-destructive', dot: 'bg-destructive', text: lastError ?? 'Failing' };
  if (status === 'unknown')
    return { tone: 'text-muted-foreground', dot: 'bg-muted-foreground', text: 'Not tried yet' };
  const parts = ['Healthy'];
  if (responseMs !== undefined) parts.push(`${String(responseMs)} ms`);
  if (lastSuccessAt) parts.push(formatAgo(lastSuccessAt));
  return { tone: 'text-muted-foreground', dot: 'bg-brand', text: parts.join(' · ') };
});

const failure = shallowRef<string>();
const switching = shallowRef(false);
const setEnabled = async (enabled: boolean) => {
  switching.value = true;
  failure.value = undefined;
  try {
    emit(
      'changed',
      await api.indexers.update({ params: { indexerId: props.indexer.id }, body: { enabled } }),
    );
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    switching.value = false;
  }
};
const enabled = computed({
  get: () => props.indexer.enabled,
  set: (value: boolean) => void setEnabled(value),
});

const testing = shallowRef(false);
const checkResult = shallowRef<CheckResult>();
const test = async () => {
  testing.value = true;
  checkResult.value = undefined;
  failure.value = undefined;
  try {
    checkResult.value = await api.indexers.test({
      params: { indexerId: props.indexer.id },
      body: {},
    });
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    testing.value = false;
  }
};

const confirming = shallowRef(false);
const removing = shallowRef(false);
const removeFailure = shallowRef<string>();
const remove = async () => {
  removing.value = true;
  removeFailure.value = undefined;
  try {
    await api.indexers.remove({ params: { indexerId: props.indexer.id } });
    confirming.value = false;
    emit('removed');
  } catch (reason) {
    removeFailure.value = problemMessage(reason);
  } finally {
    removing.value = false;
  }
};
const switchId = computed(() => `indexer-enabled-${props.indexer.id}`);
</script>

<template>
  <li class="flex flex-col gap-2 py-3" :data-indexer="indexer.name">
    <div class="flex items-start gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <div class="flex flex-wrap items-center gap-1.5">
          <label :for="switchId" class="font-medium">{{ indexer.name }}</label>
          <Badge variant="outline">{{ indexer.kind === 'torznab' ? 'Torznab' : 'Bundled' }}</Badge>
          <Badge v-if="indexer.useFlareSolverr" variant="secondary">FlareSolverr</Badge>
        </div>
        <p class="flex items-start gap-1.5 text-xs" :class="health.tone" data-testid="health">
          <span class="mt-1 size-2 shrink-0 rounded-full" :class="health.dot" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ health.text }}</span>
        </p>
        <p class="text-xs text-faint-foreground">
          Priority {{ indexer.priority }} · at least {{ indexer.minSeeders }} seeders
        </p>
      </div>
      <div class="flex min-h-11 items-center md:min-h-9">
        <ToggleSwitch :id="switchId" v-model="enabled" :disabled="switching" />
      </div>
    </div>
    <div class="flex flex-wrap gap-1">
      <Button variant="outline" size="sm" class="h-11 md:h-8" :disabled="testing" @click="test">
        <Spinner v-if="testing" data-icon="inline-start" />
        <PlugZapIcon v-else data-icon="inline-start" />
        Test
      </Button>
      <Button variant="ghost" size="sm" class="h-11 md:h-8" @click="emit('edit')">
        <PencilIcon data-icon="inline-start" />
        Edit
      </Button>
      <Button
        variant="ghost"
        size="sm"
        class="h-11 text-destructive md:h-8"
        @click="confirming = true"
      >
        <Trash2Icon data-icon="inline-start" />
        Delete
      </Button>
    </div>
    <CheckResultAlert v-if="checkResult" :result="checkResult" />
    <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>

    <AlertDialog :open="confirming" @update:open="(open) => !removing && (confirming = open)">
      <AlertDialogContent class="max-w-[calc(100%-2rem)]! gap-4 sm:max-w-lg!">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {{ indexer.name }}?</AlertDialogTitle>
          <AlertDialogDescription>
            ArrHub stops searching it. Its saved key is deleted too.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p v-if="removeFailure" role="alert" class="text-sm text-destructive">
          {{ removeFailure }}
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel :disabled="removing">Cancel</AlertDialogCancel>
          <Button variant="destructive" :disabled="removing" @click="remove">
            <Spinner v-if="removing" data-icon="inline-start" />
            Delete indexer
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </li>
</template>
