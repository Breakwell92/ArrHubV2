<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { fieldErrors, problemMessage } from '../_shared/problem';
import SettingsSwitch from '../_shared/SettingsSwitch.vue';
import { type BackupSettings, useBackupStore } from './backup-store';

/** Where backups go, how often, and how many are kept. Saved with the button. */
const store = useBackupStore();

const draft = shallowRef<BackupSettings>();
watch(
  () => store.data?.settings,
  (saved) => {
    if (saved) draft.value = { ...saved };
  },
  { immediate: true },
);
const change = <Key extends keyof BackupSettings>(key: Key, value: BackupSettings[Key]) => {
  if (draft.value) draft.value = { ...draft.value, [key]: value };
};

const intervals = [
  { hours: 6, label: 'Every 6 hours' },
  { hours: 12, label: 'Every 12 hours' },
  { hours: 24, label: 'Every day' },
  { hours: 72, label: 'Every 3 days' },
  { hours: 168, label: 'Every week' },
];
const intervalOptions = computed(() => {
  const current = draft.value?.intervalHours;
  return current === undefined || intervals.some(({ hours }) => hours === current)
    ? intervals
    : [...intervals, { hours: current, label: `Every ${String(current)} hours` }];
});

const enabled = computed({
  get: () => draft.value?.enabled ?? false,
  set: (value: boolean) => {
    change('enabled', value);
  },
});
const interval = computed({
  get: () => String(draft.value?.intervalHours ?? 24),
  set: (value: string) => {
    change('intervalHours', Number(value));
  },
});
const keep = computed({
  get: () => String(draft.value?.keep ?? ''),
  set: (value: string | number) => {
    change('keep', Number(value));
  },
});

const changed = computed(() => {
  const saved = store.data?.settings;
  const next = draft.value;
  if (!saved || !next) return false;
  return (Object.keys(saved) as (keyof BackupSettings)[]).some((key) => saved[key] !== next[key]);
});

const saving = shallowRef(false);
const status = shallowRef('');
const errors = shallowRef<Record<string, string>>({});
const save = async () => {
  if (!draft.value || saving.value) return;
  saving.value = true;
  status.value = 'Saving…';
  errors.value = {};
  try {
    await store.update({ ...draft.value });
    status.value = 'Saved.';
  } catch (reason) {
    errors.value = fieldErrors(reason);
    status.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};

const inputClass = 'h-11 md:h-9';
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle><h2>Schedule</h2></CardTitle>
      <CardDescription>
        Backs up the database and config file while ArrHub runs. Pick a folder on another disk, so a
        dead disk doesn't take the backups with it.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <form v-if="draft" class="flex flex-col gap-5" @submit.prevent="save">
        <FieldGroup class="gap-5">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel for="backup-enabled">Back up on a schedule</FieldLabel>
              <FieldDescription>Off, backups are only made when you ask.</FieldDescription>
            </FieldContent>
            <SettingsSwitch id="backup-enabled" v-model="enabled" />
          </Field>
          <Field :data-invalid="errors.folder ? true : undefined">
            <FieldLabel for="backup-folder">Folder</FieldLabel>
            <Input
              id="backup-folder"
              :model-value="draft.folder"
              spellcheck="false"
              autocomplete="off"
              :class="[inputClass, 'font-mono']"
              :aria-invalid="errors.folder ? true : undefined"
              @update:model-value="change('folder', String($event))"
            />
            <FieldDescription
              >A full path on the server. It is made if it isn't there.</FieldDescription
            >
            <FieldError v-if="errors.folder">{{ errors.folder }}</FieldError>
          </Field>
          <div class="grid gap-5 sm:grid-cols-2">
            <Field>
              <FieldLabel for="backup-interval">How often</FieldLabel>
              <NativeSelect
                id="backup-interval"
                v-model="interval"
                class="w-full [&_select]:h-11 md:[&_select]:h-9"
              >
                <NativeSelectOption
                  v-for="option in intervalOptions"
                  :key="option.hours"
                  :value="String(option.hours)"
                >
                  {{ option.label }}
                </NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field :data-invalid="errors.keep ? true : undefined">
              <FieldLabel for="backup-keep">Backups to keep</FieldLabel>
              <Input
                id="backup-keep"
                v-model="keep"
                type="number"
                inputmode="numeric"
                min="1"
                max="100"
                :class="inputClass"
              />
              <FieldDescription>Older ones are deleted, made by hand or not.</FieldDescription>
              <FieldError v-if="errors.keep">{{ errors.keep }}</FieldError>
            </Field>
          </div>
        </FieldGroup>
        <div class="flex flex-wrap items-center gap-3">
          <Button type="submit" :class="inputClass" :disabled="saving || !changed">
            <Spinner v-if="saving" data-icon="inline-start" />
            Save
          </Button>
          <p role="status" class="text-sm text-muted-foreground" data-testid="schedule-status">
            {{ changed && !saving ? 'Not saved yet' : status }}
          </p>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
