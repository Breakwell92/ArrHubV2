<script setup lang="ts">
import { PencilIcon, SaveIcon } from '@lucide/vue';
import { computed, nextTick, shallowRef } from 'vue';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useGeneralSettingsStore } from '@/features/settings/_shared/general-settings-store';
import { problemMessage } from '@/features/settings/_shared/problem';

/** The disk space warning threshold, the `diskSpaceWarningGb` setting. 0 turns warnings off. */
const props = defineProps<{ thresholdGb: number }>();
const emit = defineEmits<{ saved: [] }>();

const settings = useGeneralSettingsStore();

const editing = shallowRef(false);
const text = shallowRef('');
const saving = shallowRef(false);
const failure = shallowRef<string>();
const status = shallowRef('');

const value = computed(() => (text.value.trim() === '' ? Number.NaN : Number(text.value)));
const problem = computed(() =>
  Number.isFinite(value.value) && value.value >= 0
    ? undefined
    : 'Give a number of GB, such as 20, or 0 for no warning.',
);
const summary = computed(() =>
  props.thresholdGb === 0
    ? 'Disk space warnings are off.'
    : `ArrHub warns when a disk has less than ${String(props.thresholdGb)} GB free.`,
);

const start = async () => {
  text.value = String(props.thresholdGb);
  failure.value = undefined;
  status.value = '';
  editing.value = true;
  await nextTick();
  document.getElementById('disk-warning-gb')?.focus();
};

const save = async () => {
  if (problem.value || saving.value) return;
  if (value.value === props.thresholdGb) {
    editing.value = false;
    return;
  }
  saving.value = true;
  failure.value = undefined;
  try {
    await settings.update({ diskSpaceWarningGb: value.value });
    editing.value = false;
    status.value = 'Saved.';
    emit('saved');
  } catch (reason) {
    failure.value = problemMessage(reason);
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <div class="flex flex-col gap-3 border-t pt-4" data-testid="threshold">
    <div v-if="!editing" class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm">
        {{ summary }}
        <span role="status" class="text-muted-foreground">{{ status }}</span>
      </p>
      <Button variant="outline" size="sm" class="h-11 md:h-8" @click="start">
        <PencilIcon data-icon="inline-start" />
        Change warning
      </Button>
    </div>
    <form v-else class="flex flex-col gap-3" novalidate @submit.prevent="save">
      <Field :data-invalid="!!problem || undefined">
        <FieldLabel for="disk-warning-gb">Warn below, in GB free</FieldLabel>
        <Input
          id="disk-warning-gb"
          v-model="text"
          inputmode="decimal"
          class="h-11 max-w-40 md:h-9"
          :aria-invalid="!!problem || undefined"
        />
        <FieldError v-if="problem">{{ problem }}</FieldError>
        <FieldDescription v-else>0 turns the warning off.</FieldDescription>
      </Field>
      <Alert v-if="failure" variant="destructive" role="alert">
        <AlertDescription>{{ failure }}</AlertDescription>
      </Alert>
      <div class="flex flex-wrap gap-2">
        <Button type="submit" class="h-11 md:h-9" :disabled="saving || !!problem">
          <Spinner v-if="saving" data-icon="inline-start" />
          <SaveIcon v-else data-icon="inline-start" />
          Save warning
        </Button>
        <Button
          type="button"
          variant="ghost"
          class="h-11 md:h-9"
          :disabled="saving"
          @click="editing = false"
        >
          Cancel
        </Button>
      </div>
    </form>
  </div>
</template>
